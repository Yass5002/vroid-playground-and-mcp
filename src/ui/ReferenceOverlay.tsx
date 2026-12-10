import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Columns2,
  Crosshair,
  ExternalLink,
  FlipHorizontal2,
  Ghost,
  GripHorizontal,
  Link2,
  Link2Off,
  Lock,
  Maximize2,
  Minus,
  Move,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  useBenchStore,
  type ReferenceMediaMode,
  type ReferenceMediaPatch,
  type ReferencePipCorner,
} from '../core';
import type { VrmBenchEngine } from '../engine';

interface ReferenceOverlayProps {
  engineRef: RefObject<VrmBenchEngine | null>;
  engineReady: boolean;
  onConfigure: (patch: ReferenceMediaPatch) => void;
  onClear: () => void;
  onScrubAnimation: (timeSec: number) => void;
  onPlayAnimation: () => void;
  onPauseAnimation: () => void;
  onStepAnimation: (frames: number) => void;
}

type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

interface PipRectPx {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface MediaTransform {
  zoom: number;
  panX: number;
  panY: number;
  mirror: boolean;
}

const FRAME_STEP_SEC = 1 / 30;
const PIP_PAD_PX = 12;
const PIP_SNAP_PX = 10;
const PIP_MIN_W = 220;
const PIP_MIN_H = 160;
const PIP_CHROME_H = 66;
const FREE_SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2] as const;
const SPLIT_DEFAULT_RATIO = 0.42;
const SPLIT_MIN_RATIO = 0.24;
const SPLIT_MAX_RATIO = 0.68;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.00s';
  return `${sec.toFixed(2)}s`;
}

function formatSignedDelta(sec: number): string {
  if (!Number.isFinite(sec)) return '+0.00s';
  return `${sec >= 0 ? '+' : ''}${sec.toFixed(2)}s`;
}

function clampPanForZoom(pan: number, zoom: number): number {
  const maxPan = zoom > 1.001 ? 0.5 * (zoom - 1) : 0;
  return clamp(pan, -maxPan, maxPan);
}

function buildMediaTransformCss(t: MediaTransform): string {
  const tx = t.panX * 100;
  const ty = t.panY * 100;
  const sx = t.mirror ? -t.zoom : t.zoom;
  return `translate3d(${tx.toFixed(3)}%, ${ty.toFixed(3)}%, 0) scale(${sx.toFixed(4)}, ${t.zoom.toFixed(4)})`;
}

function getViewportRect(el: HTMLElement | null): { width: number; height: number } {
  const parent = el?.parentElement;
  if (!parent) {
    return {
      width: typeof window !== 'undefined' ? window.innerWidth : 1280,
      height: typeof window !== 'undefined' ? window.innerHeight : 720,
    };
  }
  const rect = parent.getBoundingClientRect();
  return {
    width: Math.max(320, rect.width),
    height: Math.max(240, rect.height),
  };
}

function computePipRectFromState(
  state: {
    pipScale: number;
    pipHeightRatio: number | null;
    pipX: number | null;
    pipY: number | null;
    pipCorner: ReferencePipCorner;
    naturalWidth: number | null;
    naturalHeight: number | null;
    kind: 'video' | 'image';
  },
  vp: { width: number; height: number },
  minimized: boolean,
): PipRectPx {
  const maxW = Math.max(PIP_MIN_W, Math.round(vp.width * 0.85));
  const maxH = Math.max(PIP_MIN_H, Math.round(vp.height * 0.85));
  const width = clamp(Math.round(vp.width * state.pipScale), PIP_MIN_W, maxW);

  let height: number;
  if (minimized) {
    height = 36;
  } else if (typeof state.pipHeightRatio === 'number' && Number.isFinite(state.pipHeightRatio)) {
    height = clamp(Math.round(vp.height * state.pipHeightRatio), PIP_MIN_H, maxH);
  } else {
    const aspect =
      state.naturalWidth && state.naturalHeight && state.naturalHeight > 0
        ? state.naturalWidth / state.naturalHeight
        : 16 / 9;
    const chrome = state.kind === 'video' ? PIP_CHROME_H : 36;
    const idealMediaH = Math.round(width / clamp(aspect, 0.35, 3.0));
    height = clamp(idealMediaH + chrome, PIP_MIN_H, Math.min(maxH, Math.round(vp.height * 0.78)));
  }

  const freeW = Math.max(0, vp.width - width - PIP_PAD_PX * 2);
  const freeH = Math.max(0, vp.height - height - PIP_PAD_PX * 2);

  let left: number;
  if (typeof state.pipX === 'number' && Number.isFinite(state.pipX)) {
    left = PIP_PAD_PX + Math.round(clamp(state.pipX, 0, 1) * freeW);
  } else {
    left =
      state.pipCorner === 'top-right' || state.pipCorner === 'bottom-right'
        ? vp.width - width - PIP_PAD_PX
        : PIP_PAD_PX;
  }

  let top: number;
  if (typeof state.pipY === 'number' && Number.isFinite(state.pipY)) {
    top = PIP_PAD_PX + Math.round(clamp(state.pipY, 0, 1) * freeH);
  } else {
    top =
      state.pipCorner === 'bottom-left' || state.pipCorner === 'bottom-right'
        ? Math.max(PIP_PAD_PX, vp.height - height - (vp.width < 768 ? 72 : 16))
        : PIP_PAD_PX;
  }

  left = clamp(left, PIP_PAD_PX, Math.max(PIP_PAD_PX, vp.width - width - PIP_PAD_PX));
  top = clamp(top, PIP_PAD_PX, Math.max(PIP_PAD_PX, vp.height - height - PIP_PAD_PX));

  return { left, top, width, height };
}

function setPreservesPitch(video: HTMLVideoElement): void {
  const v = video as HTMLVideoElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  if ('preservesPitch' in v) v.preservesPitch = true;
  if ('mozPreservesPitch' in v) v.mozPreservesPitch = true;
  if ('webkitPreservesPitch' in v) v.webkitPreservesPitch = true;
}

export function ReferenceOverlay({
  engineRef,
  engineReady,
  onConfigure,
  onClear,
  onScrubAnimation,
  onPlayAnimation,
  onPauseAnimation,
  onStepAnimation,
}: ReferenceOverlayProps) {
  // Subscribe ONLY to low-frequency fields — NEVER subscribe to animation.timeSec!
  const referenceMedia = useBenchStore((s) => s.referenceMedia);
  const activeClipId = useBenchStore((s) => s.animation.activeClipId);
  const animPlaying = useBenchStore((s) => s.animation.playing);
  const animDuration = useBenchStore((s) => s.animation.duration);
  const patchReferenceMedia = useBenchStore((s) => s.patchReferenceMedia);

  const containerRef = useRef<HTMLElement | null>(null);
  const splitPanelRef = useRef<HTMLElement | null>(null);
  const mediaStageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // Direct DOM refs for zero-React-render playback HUD & zoom badge
  const scrubInputRef = useRef<HTMLInputElement | null>(null);
  const timeCurrentRef = useRef<HTMLSpanElement | null>(null);
  const timeDurationRef = useRef<HTMLSpanElement | null>(null);
  const zoomBadgeRef = useRef<HTMLDivElement | null>(null);
  const jogBadgeRef = useRef<HTMLDivElement | null>(null);

  // Keep fresh state in refs for rAF loop & native gesture handlers
  const refMediaRef = useRef(referenceMedia);
  refMediaRef.current = referenceMedia;
  const activeClipIdRef = useRef(activeClipId);
  activeClipIdRef.current = activeClipId;
  const onConfigureRef = useRef(onConfigure);
  onConfigureRef.current = onConfigure;
  const onScrubAnimationRef = useRef(onScrubAnimation);
  onScrubAnimationRef.current = onScrubAnimation;
  const onPlayAnimationRef = useRef(onPlayAnimation);
  onPlayAnimationRef.current = onPlayAnimation;
  const onPauseAnimationRef = useRef(onPauseAnimation);
  onPauseAnimationRef.current = onPauseAnimation;

  // Audio-safe PLL & coalesced seek state
  const playPendingRef = useRef(false);
  const lastHardSeekMsRef = useRef(0);
  const lastRateAdjustMsRef = useRef(0);
  const pendingSeekSecRef = useRef<number | null>(null);
  const seekFallbackTimerRef = useRef<number | null>(null);
  const userScrubbingBarRef = useRef(false);
  const wheelCommitTimerRef = useRef<number | null>(null);
  const clickToggleTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  // Live direct-DOM transform state (commits to store only on gesture end / debounce)
  const liveTransformRef = useRef<MediaTransform>({
    zoom: referenceMedia?.zoom ?? 1,
    panX: referenceMedia?.panX ?? 0,
    panY: referenceMedia?.panY ?? 0,
    mirror: referenceMedia?.mirror ?? false,
  });

  // UI state
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 1280,
    height: 720,
  });
  const [minimized, setMinimized] = useState(false);
  const [showTuneDrawer, setShowTuneDrawer] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [freeSpeed, setFreeSpeed] = useState<number>(1);
  const [freeLoop, setFreeLoop] = useState<boolean>(true);
  const [nativePipActive, setNativePipActive] = useState(false);
  const [splitRatio, setSplitRatio] = useState<number>(SPLIT_DEFAULT_RATIO);
  const [ghostAlignMode, setGhostAlignMode] = useState<boolean>(false);
  const [activeGesture, setActiveGesture] = useState<'none' | 'move' | 'resize' | 'pan' | 'jog' | 'split'>('none');

  const freeSpeedRef = useRef(freeSpeed);
  freeSpeedRef.current = freeSpeed;
  const freeLoopRef = useRef(freeLoop);
  freeLoopRef.current = freeLoop;

  // Active gesture sessions (mutated at 60-120fps without React re-renders)
  const pipGestureRef = useRef<{
    type: 'move' | 'resize';
    handle?: ResizeHandle;
    startClientX: number;
    startClientY: number;
    startRect: PipRectPx;
    currentRect: PipRectPx;
    vp: { width: number; height: number };
    aspectRatio: number;
    moved: boolean;
  } | null>(null);

  const stagePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const stageGestureRef = useRef<
    | {
        type: 'pan';
        pointerId: number;
        startX: number;
        startY: number;
        startPanX: number;
        startPanY: number;
        stageW: number;
        stageH: number;
        moved: boolean;
      }
    | {
        type: 'jog';
        pointerId: number;
        startX: number;
        startTime: number;
        duration: number;
        moved: boolean;
      }
    | {
        type: 'pinch';
        startDist: number;
        startMidX: number;
        startMidY: number;
        startZoom: number;
        startPanX: number;
        startPanY: number;
        stageRect: DOMRect;
      }
    | {
        type: 'pip-move';
        pointerId: number;
        startClientX: number;
        startClientY: number;
        startRect: PipRectPx;
        currentRect: PipRectPx;
        vp: { width: number; height: number };
        moved: boolean;
      }
    | null
  >(null);

  const splitDragRef = useRef<{
    startX: number;
    startRatio: number;
    vpWidth: number;
    currentRatio: number;
  } | null>(null);

  const nativePipSupported =
    typeof document !== 'undefined' && Boolean(document.pictureInPictureEnabled);

  // Sync liveTransformRef with external store changes (e.g., MCP commands or reset button)
  const applyMediaTransformDirect = useCallback((next: MediaTransform) => {
    liveTransformRef.current = next;
    const css = buildMediaTransformCss(next);
    if (videoRef.current) videoRef.current.style.transform = css;
    if (imgRef.current) imgRef.current.style.transform = css;
    if (zoomBadgeRef.current) {
      if (next.zoom > 1.01) {
        zoomBadgeRef.current.textContent = `${next.zoom.toFixed(1)}×`;
        zoomBadgeRef.current.style.opacity = '1';
      } else {
        zoomBadgeRef.current.style.opacity = '0';
      }
    }
  }, []);

  useEffect(() => {
    if (!referenceMedia) return;
    if (stageGestureRef.current?.type === 'pan' || stageGestureRef.current?.type === 'pinch') return;
    applyMediaTransformDirect({
      zoom: referenceMedia.zoom,
      panX: referenceMedia.panX,
      panY: referenceMedia.panY,
      mirror: referenceMedia.mirror,
    });
  }, [
    referenceMedia?.zoom,
    referenceMedia?.panX,
    referenceMedia?.panY,
    referenceMedia?.mirror,
    referenceMedia?.mode,
    referenceMedia?.sourceUrl,
    applyMediaTransformDirect,
  ]);

  // Exit ghost alignment on Escape or mode change
  useEffect(() => {
    if (referenceMedia?.mode !== 'ghost') {
      setGhostAlignMode(false);
    }
  }, [referenceMedia?.mode]);

  useEffect(() => {
    if (!ghostAlignMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setGhostAlignMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ghostAlignMode]);

  // Measure parent viewport container whenever mounted or window resizes
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !referenceMedia?.visible || referenceMedia.mode !== 'pip') return;
    const parent = el.parentElement;
    if (!parent) return;

    const update = () => {
      const r = parent.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setViewportSize({ width: r.width, height: r.height });
      }
    };
    update();

    const ro = new ResizeObserver(update);
    ro.observe(parent);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [referenceMedia?.visible, referenceMedia?.mode]);

  // Register live media element with VrmBenchEngine so viewport_screenshot composites accurately
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!referenceMedia || !referenceMedia.visible) {
      engine.setReferenceMediaSourceProvider(null);
      return;
    }

    engine.setReferenceMediaSourceProvider(() => {
      const latest = useBenchStore.getState().referenceMedia;
      if (!latest || !latest.visible) return null;
      const el = latest.kind === 'video' ? videoRef.current : imgRef.current;
      if (!el) return null;
      const liveTime =
        latest.kind === 'video' && videoRef.current && Number.isFinite(videoRef.current.currentTime)
          ? Number(videoRef.current.currentTime.toFixed(3))
          : latest.currentTimeSec;
      const liveT = liveTransformRef.current;
      return {
        element: el,
        state: {
          ...latest,
          currentTimeSec: liveTime,
          zoom: liveT.zoom,
          panX: liveT.panX,
          panY: liveT.panY,
        },
      };
    });

    return () => {
      engine.setReferenceMediaSourceProvider(null);
    };
  }, [engineRef, engineReady, referenceMedia?.sourceUrl, referenceMedia?.kind, referenceMedia?.visible]);

  // Track browser native Picture-in-Picture enter/leave events
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnter = () => setNativePipActive(true);
    const onLeave = () => setNativePipActive(false);
    video.addEventListener('enterpictureinpicture', onEnter);
    video.addEventListener('leavepictureinpicture', onLeave);
    return () => {
      video.removeEventListener('enterpictureinpicture', onEnter);
      video.removeEventListener('leavepictureinpicture', onLeave);
    };
  }, [referenceMedia?.sourceUrl, referenceMedia?.mode]);

  // Single-flight coalesced video seek queue — prevents decoder freeze when scrubbing rapidly
  const flushPendingSeek = useCallback(() => {
    if (seekFallbackTimerRef.current !== null) {
      window.clearTimeout(seekFallbackTimerRef.current);
      seekFallbackTimerRef.current = null;
    }
    const video = videoRef.current;
    const target = pendingSeekSecRef.current;
    if (!video || target === null) return;
    if (video.readyState < 1) return;
    if (video.seeking) {
      // Wait for seeked or short safety fallback
      seekFallbackTimerRef.current = window.setTimeout(() => {
        seekFallbackTimerRef.current = null;
        const v = videoRef.current;
        const t = pendingSeekSecRef.current;
        if (v && t !== null && !v.seeking && Math.abs(v.currentTime - t) > 0.004) {
          pendingSeekSecRef.current = null;
          try {
            v.currentTime = t;
          } catch {
            // ignore
          }
        }
      }, 110);
      return;
    }
    pendingSeekSecRef.current = null;
    if (Math.abs(video.currentTime - target) > 0.004) {
      try {
        video.currentTime = target;
      } catch {
        // ignore transient media errors
      }
    }
  }, []);

  const queueVideoSeek = useCallback(
    (targetSec: number) => {
      const video = videoRef.current;
      if (!video) return;
      const dur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : (refMediaRef.current?.durationSec ?? 0);
      const clamped = dur > 0 ? clamp(targetSec, 0, dur) : Math.max(0, targetSec);
      pendingSeekSecRef.current = clamped;
      flushPendingSeek();
    },
    [flushPendingSeek],
  );

  // Guarded play helper to prevent AbortError / decoder stalls
  const safePlayVideo = useCallback((video: HTMLVideoElement) => {
    if (!video.paused || playPendingRef.current) return;
    playPendingRef.current = true;
    const p = video.play();
    if (p && typeof p.then === 'function') {
      p.then(
        () => {
          playPendingRef.current = false;
        },
        () => {
          playPendingRef.current = false;
        },
      );
    } else {
      playPendingRef.current = false;
    }
  }, []);

  // Keep muted / loop / freeSpeed applied cleanly without restarting rAF
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !referenceMedia || referenceMedia.kind !== 'video') return;
    setPreservesPitch(video);
    video.muted = referenceMedia.muted;
    const isSynced = referenceMedia.syncEnabled && Boolean(activeClipId);
    video.loop = !isSynced && freeLoop;
    if (!isSynced) {
      const safeFree = clamp(freeSpeed, 0.25, 4);
      if (Math.abs(video.playbackRate - safeFree) > 0.005) {
        video.playbackRate = safeFree;
      }
    }
  }, [
    referenceMedia?.muted,
    referenceMedia?.syncEnabled,
    referenceMedia?.sourceUrl,
    referenceMedia?.mode,
    activeClipId,
    freeLoop,
    freeSpeed,
  ]);

  // Audio-Safe PLL Sync + Direct DOM HUD rAF Loop (ZERO React re-renders per frame!)
  useEffect(() => {
    if (!referenceMedia || referenceMedia.kind !== 'video' || !referenceMedia.visible) return;

    let rafId = 0;
    let lastHudText = '';
    let lastDurText = '';

    const tick = () => {
      rafId = window.requestAnimationFrame(tick);

      const ref = refMediaRef.current;
      const video = videoRef.current;
      if (!ref || ref.kind !== 'video' || !ref.visible || !video) return;

      const engine = engineRef.current;
      const clock = engine
        ? engine.getLivePlaybackClock()
        : (() => {
            const a = useBenchStore.getState().animation;
            return {
              playing: a.playing,
              timeSec: a.timeSec,
              duration: a.duration,
              speed: a.speed,
              loop: a.loop,
              activeClipId: a.activeClipId,
            };
          })();

      const hasValidVideoDur = Number.isFinite(video.duration) && video.duration > 0;
      const videoDur = hasValidVideoDur ? video.duration : (ref.durationSec ?? 0);
      const isSynced = ref.syncEnabled && Boolean(clock.activeClipId);
      const isUserJogging = stageGestureRef.current?.type === 'jog';

      // 1. Sync video transport to 3D animation clock when linked
      if (isSynced && video.readyState >= 1 && !userScrubbingBarRef.current && !isUserJogging) {
        const targetRaw = clock.timeSec + ref.offsetSec;
        const targetTime = videoDur > 0 ? clamp(targetRaw, 0, videoDur) : Math.max(0, targetRaw);
        const baseSpeed = clamp(clock.speed || 1, 0.25, 4);

        if (clock.playing) {
          // If animation runs longer than reference clip, hold cleanly at last frame
          if (videoDur > 0 && targetTime >= videoDur - 0.035) {
            if (!video.paused) video.pause();
          } else {
            if (video.paused && !video.ended) {
              // Snap once before starting playback if far off
              if (Math.abs(video.currentTime - targetTime) > 0.12 && !video.seeking) {
                try {
                  video.currentTime = targetTime;
                  lastHardSeekMsRef.current = performance.now();
                } catch {
                  // ignore
                }
              }
              if (Math.abs(video.playbackRate - baseSpeed) > 0.008) {
                video.playbackRate = baseSpeed;
              }
              safePlayVideo(video);
            } else if (!video.paused) {
              const now = performance.now();
              const drift = targetTime - video.currentTime;
              const absDrift = Math.abs(drift);

              if (absDrift >= 0.65) {
                // Hard jump (loop wrap, manual seek, or offset jump) — never spam seeks
                if (!video.seeking && now - lastHardSeekMsRef.current > 450) {
                  lastHardSeekMsRef.current = now;
                  try {
                    video.currentTime = targetTime;
                  } catch {
                    // ignore
                  }
                  if (Math.abs(video.playbackRate - baseSpeed) > 0.008) {
                    video.playbackRate = baseSpeed;
                    lastRateAdjustMsRef.current = now;
                  }
                }
              } else if (absDrift >= 0.08) {
                // Soft PLL rate steering — zero audio buffer flushes, zero glitches!
                if (now - lastRateAdjustMsRef.current > 180) {
                  const factor = clamp(1 + drift * 0.45, 0.88, 1.14);
                  const desiredRate = clamp(baseSpeed * factor, 0.25, 4);
                  if (Math.abs(video.playbackRate - desiredRate) > 0.008) {
                    video.playbackRate = desiredRate;
                    lastRateAdjustMsRef.current = now;
                  }
                }
              } else {
                // Inside 80ms deadband — lock cleanly to exact baseSpeed so audio is pristine
                if (
                  now - lastRateAdjustMsRef.current > 180 &&
                  Math.abs(video.playbackRate - baseSpeed) > 0.008
                ) {
                  video.playbackRate = baseSpeed;
                  lastRateAdjustMsRef.current = now;
                }
              }
            }
          }
        } else {
          // Paused: pause video once and use coalesced single-flight seek
          if (!video.paused) {
            video.pause();
          }
          if (Math.abs(video.playbackRate - baseSpeed) > 0.01) {
            video.playbackRate = baseSpeed;
          }
          if (Math.abs(video.currentTime - targetTime) > 0.015) {
            queueVideoSeek(targetTime);
          }
        }
      }

      // 2. Direct DOM HUD updates (scrub slider + monospace readout)
      const displayTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      const displayDur = videoDur > 0 ? videoDur : clock.duration;

      if (scrubInputRef.current && !userScrubbingBarRef.current) {
        const maxVal = Math.max(displayDur, 0.01);
        if (Math.abs(Number(scrubInputRef.current.max) - maxVal) > 0.01) {
          scrubInputRef.current.max = String(maxVal);
        }
        scrubInputRef.current.value = String(clamp(displayTime, 0, maxVal));
      }

      const curText = formatTime(displayTime);
      if (timeCurrentRef.current && curText !== lastHudText) {
        timeCurrentRef.current.textContent = curText;
        lastHudText = curText;
      }

      const durText = formatTime(displayDur);
      if (timeDurationRef.current && durText !== lastDurText) {
        timeDurationRef.current.textContent = durText;
        lastDurText = durText;
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      if (seekFallbackTimerRef.current !== null) {
        window.clearTimeout(seekFallbackTimerRef.current);
        seekFallbackTimerRef.current = null;
      }
    };
  }, [
    engineRef,
    referenceMedia?.kind,
    referenceMedia?.visible,
    referenceMedia?.sourceUrl,
    referenceMedia?.mode,
    queueVideoSeek,
    safePlayVideo,
  ]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (wheelCommitTimerRef.current !== null) window.clearTimeout(wheelCommitTimerRef.current);
      if (clickToggleTimerRef.current !== null) window.clearTimeout(clickToggleTimerRef.current);
      if (seekFallbackTimerRef.current !== null) window.clearTimeout(seekFallbackTimerRef.current);
    };
  }, []);

  // --- Video metadata & playback handlers ---

  const handleVideoLoadedMetadata = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    setPreservesPitch(video);
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
    const nw = video.videoWidth > 0 ? video.videoWidth : null;
    const nh = video.videoHeight > 0 ? video.videoHeight : null;
    patchReferenceMedia({
      durationSec: dur,
      naturalWidth: nw,
      naturalHeight: nh,
    });
  }, [patchReferenceMedia]);

  const handleImageLoad = useCallback(() => {
    const img = imgRef.current;
    if (!img) return;
    patchReferenceMedia({
      naturalWidth: img.naturalWidth > 0 ? img.naturalWidth : null,
      naturalHeight: img.naturalHeight > 0 ? img.naturalHeight : null,
    });
  }, [patchReferenceMedia]);

  // Unified transport actions (Synced -> controls 3D animation; Free -> controls video directly)
  const handleTogglePlay = useCallback(() => {
    const ref = refMediaRef.current;
    const video = videoRef.current;
    if (!ref || ref.kind !== 'video') return;
    const synced = ref.syncEnabled && Boolean(activeClipIdRef.current);
    if (synced) {
      const clock = engineRef.current?.getLivePlaybackClock();
      const playingNow = clock ? clock.playing : useBenchStore.getState().animation.playing;
      if (playingNow) onPauseAnimationRef.current();
      else onPlayAnimationRef.current();
    } else if (video) {
      if (video.paused || video.ended) {
        if (video.ended) {
          video.currentTime = 0;
        }
        video.playbackRate = clamp(freeSpeedRef.current, 0.25, 4);
        safePlayVideo(video);
      } else {
        video.pause();
      }
    }
  }, [engineRef, safePlayVideo]);

  const handleStep = useCallback(
    (frames: number) => {
      const ref = refMediaRef.current;
      const video = videoRef.current;
      if (!ref || ref.kind !== 'video') return;
      const synced = ref.syncEnabled && Boolean(activeClipIdRef.current);
      if (synced) {
        onStepAnimation(frames);
      } else if (video) {
        if (!video.paused) video.pause();
        const dur = Number.isFinite(video.duration) ? video.duration : (ref.durationSec ?? 0);
        const next = clamp(video.currentTime + frames * FRAME_STEP_SEC, 0, Math.max(dur, 0));
        queueVideoSeek(next);
      }
    },
    [onStepAnimation, queueVideoSeek],
  );

  const scrubToVideoTime = useCallback(
    (targetVideoSec: number) => {
      const ref = refMediaRef.current;
      const video = videoRef.current;
      if (!ref || ref.kind !== 'video' || !video) return;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (ref.durationSec ?? 0);
      const clampedVideo = dur > 0 ? clamp(targetVideoSec, 0, dur) : Math.max(0, targetVideoSec);
      queueVideoSeek(clampedVideo);
      if (scrubInputRef.current) {
        scrubInputRef.current.value = String(clampedVideo);
      }
      if (timeCurrentRef.current) {
        timeCurrentRef.current.textContent = formatTime(clampedVideo);
      }
      const synced = ref.syncEnabled && Boolean(activeClipIdRef.current);
      if (synced) {
        const clipDur = engineRef.current?.getLivePlaybackClock().duration ?? useBenchStore.getState().animation.duration;
        const animTime = clamp(clampedVideo - ref.offsetSec, 0, Math.max(clipDur, 0));
        onScrubAnimationRef.current(animTime);
      }
    },
    [engineRef, queueVideoSeek],
  );

  const handleToggleNativePip = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !nativePipSupported) return;
    try {
      if (document.pictureInPictureElement === video) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // Ignore browser PiP refusal
    }
  }, [nativePipSupported]);

  // --- Commit helpers for PiP geometry ---

  const applyPipRectDirect = useCallback((rect: PipRectPx) => {
    const el = containerRef.current;
    if (!el) return;
    el.style.left = `${rect.left}px`;
    el.style.top = `${rect.top}px`;
    el.style.width = `${rect.width}px`;
    el.style.height = `${rect.height}px`;
    el.style.transform = '';
  }, []);

  const commitPipRectToStore = useCallback(
    (rect: PipRectPx, vp: { width: number; height: number }, commitSize: boolean) => {
      const freeW = Math.max(0, vp.width - rect.width - PIP_PAD_PX * 2);
      const freeH = Math.max(0, vp.height - rect.height - PIP_PAD_PX * 2);
      const pipX = freeW > 1 ? Number(clamp((rect.left - PIP_PAD_PX) / freeW, 0, 1).toFixed(4)) : 0;
      const pipY = freeH > 1 ? Number(clamp((rect.top - PIP_PAD_PX) / freeH, 0, 1).toFixed(4)) : 0;

      const patch: ReferenceMediaPatch = { pipX, pipY };
      if (commitSize) {
        patch.pipScale = Number(clamp(rect.width / vp.width, 0.15, 0.85).toFixed(4));
        if (!minimized) {
          patch.pipHeightRatio = Number(clamp(rect.height / vp.height, 0.15, 0.85).toFixed(4));
        }
      }
      onConfigureRef.current(patch);
    },
    [minimized],
  );

  // Soft edge-snap helper for PiP movement
  const computeSnappedPos = (
    rawLeft: number,
    rawTop: number,
    width: number,
    height: number,
    vp: { width: number; height: number },
  ): { left: number; top: number } => {
    const minL = PIP_PAD_PX;
    const maxL = Math.max(PIP_PAD_PX, vp.width - width - PIP_PAD_PX);
    const minT = PIP_PAD_PX;
    const maxT = Math.max(PIP_PAD_PX, vp.height - height - PIP_PAD_PX);
    let left = clamp(rawLeft, minL, maxL);
    let top = clamp(rawTop, minT, maxT);
    if (Math.abs(left - minL) <= PIP_SNAP_PX) left = minL;
    else if (Math.abs(left - maxL) <= PIP_SNAP_PX) left = maxL;
    if (Math.abs(top - minT) <= PIP_SNAP_PX) top = minT;
    else if (Math.abs(top - maxT) <= PIP_SNAP_PX) top = maxT;
    return { left: Math.round(left), top: Math.round(top) };
  };

  // --- PiP Header Move & 8-way Edge/Corner Resize (direct DOM, zero re-renders during drag) ---

  const beginPipHeaderDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const ref = refMediaRef.current;
      if (!ref || ref.mode !== 'pip') return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if ((e.target as HTMLElement).closest('button, input')) return;

      const vp = getViewportRect(containerRef.current);
      const startRect = computePipRectFromState(ref, vp, minimized);

      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);

      pipGestureRef.current = {
        type: 'move',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startRect,
        currentRect: { ...startRect },
        vp,
        aspectRatio: startRect.width / Math.max(1, startRect.height),
        moved: false,
      };
      setActiveGesture('move');
    },
    [minimized],
  );

  const beginPipResize = useCallback(
    (handle: ResizeHandle, e: ReactPointerEvent<HTMLElement>) => {
      const ref = refMediaRef.current;
      if (!ref || ref.mode !== 'pip' || minimized) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;

      const vp = getViewportRect(containerRef.current);
      const startRect = computePipRectFromState(ref, vp, false);

      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);

      const naturalAspect =
        ref.naturalWidth && ref.naturalHeight && ref.naturalHeight > 0
          ? ref.naturalWidth / ref.naturalHeight
          : startRect.width / Math.max(1, startRect.height - PIP_CHROME_H);

      pipGestureRef.current = {
        type: 'resize',
        handle,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startRect,
        currentRect: { ...startRect },
        vp,
        aspectRatio: clamp(naturalAspect, 0.35, 3.0),
        moved: false,
      };
      setActiveGesture('resize');
    },
    [minimized],
  );

  const handlePipChromePointerMove = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const sess = pipGestureRef.current;
    if (!sess) return;
    const dx = e.clientX - sess.startClientX;
    const dy = e.clientY - sess.startClientY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) sess.moved = true;

    const { startRect, vp } = sess;

    if (sess.type === 'move') {
      const snapped = computeSnappedPos(
        startRect.left + dx,
        startRect.top + dy,
        startRect.width,
        startRect.height,
        vp,
      );
      sess.currentRect = { ...startRect, left: snapped.left, top: snapped.top };
      const el = containerRef.current;
      if (el) {
        // Pure GPU translate3d during drag (zero layout reflow!)
        el.style.transform = `translate3d(${snapped.left - startRect.left}px, ${snapped.top - startRect.top}px, 0)`;
      }
      return;
    }

    if (sess.type === 'resize' && sess.handle) {
      const h = sess.handle;
      const maxW = Math.max(PIP_MIN_W, Math.round(vp.width * 0.85));
      const maxH = Math.max(PIP_MIN_H, Math.round(vp.height * 0.85));
      let { left, top, width, height } = startRect;

      const isCorner = h.length === 2;
      const lockAspect = isCorner && !e.shiftKey;
      const chrome = refMediaRef.current?.kind === 'video' ? PIP_CHROME_H : 36;

      if (h.includes('e')) {
        width = clamp(startRect.width + dx, PIP_MIN_W, Math.min(maxW, vp.width - startRect.left - PIP_PAD_PX));
      }
      if (h.includes('w')) {
        const rightEdge = startRect.left + startRect.width;
        const maxLeft = rightEdge - PIP_MIN_W;
        const minLeft = Math.max(PIP_PAD_PX, rightEdge - maxW);
        left = clamp(startRect.left + dx, minLeft, maxLeft);
        width = rightEdge - left;
      }

      if (lockAspect) {
        const targetH = Math.round(width / sess.aspectRatio + chrome);
        const clampedH = clamp(targetH, PIP_MIN_H, maxH);
        if (h.includes('n')) {
          const bottomEdge = startRect.top + startRect.height;
          top = clamp(bottomEdge - clampedH, PIP_PAD_PX, bottomEdge - PIP_MIN_H);
          height = bottomEdge - top;
        } else {
          height = clamp(clampedH, PIP_MIN_H, Math.min(maxH, vp.height - startRect.top - PIP_PAD_PX));
        }
      } else {
        if (h.includes('s')) {
          height = clamp(startRect.height + dy, PIP_MIN_H, Math.min(maxH, vp.height - startRect.top - PIP_PAD_PX));
        }
        if (h.includes('n')) {
          const bottomEdge = startRect.top + startRect.height;
          const maxTop = bottomEdge - PIP_MIN_H;
          const minTop = Math.max(PIP_PAD_PX, bottomEdge - maxH);
          top = clamp(startRect.top + dy, minTop, maxTop);
          height = bottomEdge - top;
        }
      }

      const nextRect: PipRectPx = {
        left: Math.round(left),
        top: Math.round(top),
        width: Math.round(width),
        height: Math.round(height),
      };
      sess.currentRect = nextRect;
      applyPipRectDirect(nextRect);
    }
  }, [applyPipRectDirect]);

  const handlePipChromePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const sess = pipGestureRef.current;
      if (!sess) return;
      pipGestureRef.current = null;
      setActiveGesture('none');
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      applyPipRectDirect(sess.currentRect);
      if (sess.moved) {
        commitPipRectToStore(sess.currentRect, sess.vp, sess.type === 'resize');
      }
    },
    [applyPipRectDirect, commitPipRectToStore],
  );

  // --- Cursor-Anchored Zoom Helper (used by wheel, trackpad pinch, and double-click/tap) ---

  const commitTransformDebounced = useCallback((t: MediaTransform, immediate = false) => {
    if (wheelCommitTimerRef.current !== null) {
      window.clearTimeout(wheelCommitTimerRef.current);
      wheelCommitTimerRef.current = null;
    }
    const patch: ReferenceMediaPatch = {
      zoom: Number(t.zoom.toFixed(3)),
      panX: Number(t.panX.toFixed(4)),
      panY: Number(t.panY.toFixed(4)),
    };
    if (immediate) {
      onConfigureRef.current(patch);
    } else {
      wheelCommitTimerRef.current = window.setTimeout(() => {
        wheelCommitTimerRef.current = null;
        onConfigureRef.current(patch);
      }, 140);
    }
  }, []);

  const zoomAtClientPoint = useCallback(
    (clientX: number, clientY: number, nextZoomRaw: number, immediateCommit = false) => {
      const stage = mediaStageRef.current;
      const cur = liveTransformRef.current;
      const nextZoom = clamp(nextZoomRaw, 1, 4);

      if (!stage || nextZoom <= 1.005) {
        const reset: MediaTransform = { zoom: 1, panX: 0, panY: 0, mirror: cur.mirror };
        applyMediaTransformDirect(reset);
        commitTransformDebounced(reset, immediateCommit);
        return;
      }

      const rect = stage.getBoundingClientRect();
      const nx = rect.width > 0 ? (clientX - rect.left) / rect.width - 0.5 : 0;
      const ny = rect.height > 0 ? (clientY - rect.top) / rect.height - 0.5 : 0;

      // Keep the media point under (nx, ny) stationary during zoom:
      // screenOffset = pan + zoom * mediaLocal => mediaLocal = (nx - pan) / cur.zoom
      const scaleRatio = nextZoom / cur.zoom;
      const rawPanX = nx - (nx - cur.panX) * scaleRatio;
      const rawPanY = ny - (ny - cur.panY) * scaleRatio;

      const next: MediaTransform = {
        zoom: nextZoom,
        panX: clampPanForZoom(rawPanX, nextZoom),
        panY: clampPanForZoom(rawPanY, nextZoom),
        mirror: cur.mirror,
      };
      applyMediaTransformDirect(next);
      commitTransformDebounced(next, immediateCommit);
    },
    [applyMediaTransformDirect, commitTransformDebounced],
  );

  // Native non-passive wheel listener for smooth cursor-anchored zoom + trackpad pinch
  useEffect(() => {
    const stage = mediaStageRef.current;
    if (!stage || !referenceMedia?.visible) return;
    if (referenceMedia.mode === 'ghost' && !ghostAlignMode) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const cur = liveTransformRef.current;
      // Trackpad pinch sets ctrlKey=true with smaller deltaY; mouse wheel uses larger deltaY
      const sensitivity = e.ctrlKey ? 0.012 : 0.0022;
      const delta = clamp(-e.deltaY * sensitivity, -0.45, 0.45);
      const nextZoom = clamp(cur.zoom * Math.exp(delta), 1, 4);
      zoomAtClientPoint(e.clientX, e.clientY, nextZoom, false);
    };

    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [referenceMedia?.visible, referenceMedia?.mode, referenceMedia?.sourceUrl, ghostAlignMode, zoomAtClientPoint]);

  // --- Unified Media Stage Pointer Gestures: 2-finger pinch/pan, drag-to-pan, drag-to-move PiP, Shift+drag jog-scrub, click play/pause, dblclick zoom ---

  const handleStagePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const ref = refMediaRef.current;
      if (!ref) return;
      if (ref.mode === 'ghost' && !ghostAlignMode) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;

      const stage = mediaStageRef.current;
      if (!stage) return;

      e.preventDefault();
      e.stopPropagation();
      stage.setPointerCapture(e.pointerId);
      stagePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      // 2-finger touch pinch-to-zoom & pan
      if (stagePointersRef.current.size === 2) {
        const pts = Array.from(stagePointersRef.current.values());
        const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX = (pts[0].x + pts[1].x) * 0.5;
        const midY = (pts[0].y + pts[1].y) * 0.5;
        const cur = liveTransformRef.current;
        stageGestureRef.current = {
          type: 'pinch',
          startDist: dist,
          startMidX: midX,
          startMidY: midY,
          startZoom: cur.zoom,
          startPanX: cur.panX,
          startPanY: cur.panY,
          stageRect: stage.getBoundingClientRect(),
        };
        setActiveGesture('pan');
        return;
      }

      if (stagePointersRef.current.size > 2) return;

      // Shift + drag on video -> smooth horizontal jog-scrub
      if (e.shiftKey && ref.kind === 'video' && videoRef.current) {
        const video = videoRef.current;
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (ref.durationSec ?? 0);
        if (dur > 0) {
          stageGestureRef.current = {
            type: 'jog',
            pointerId: e.pointerId,
            startX: e.clientX,
            startTime: video.currentTime,
            duration: dur,
            moved: false,
          };
          setActiveGesture('jog');
          return;
        }
      }

      const cur = liveTransformRef.current;
      // Alt+drag or unzoomed drag inside PiP -> drag-move PiP effortlessly
      if (ref.mode === 'pip' && (e.altKey || cur.zoom <= 1.01)) {
        const vp = getViewportRect(containerRef.current);
        const startRect = computePipRectFromState(ref, vp, minimized);
        stageGestureRef.current = {
          type: 'pip-move',
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startRect,
          currentRect: { ...startRect },
          vp,
          moved: false,
        };
        setActiveGesture('move');
        return;
      }

      // Zoomed (> 1x) -> 1:1 drag-to-pan
      if (cur.zoom > 1.01) {
        const rect = stage.getBoundingClientRect();
        stageGestureRef.current = {
          type: 'pan',
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          startPanX: cur.panX,
          startPanY: cur.panY,
          stageW: Math.max(1, rect.width),
          stageH: Math.max(1, rect.height),
          moved: false,
        };
        setActiveGesture('pan');
        return;
      }

      // Unzoomed in Split/Ghost: track pointer for tap/click/double-tap
      stageGestureRef.current = {
        type: 'pan',
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startPanX: cur.panX,
        startPanY: cur.panY,
        stageW: 1,
        stageH: 1,
        moved: false,
      };
    },
    [ghostAlignMode, minimized],
  );

  const handleStagePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!stagePointersRef.current.has(e.pointerId)) return;
      stagePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      const sess = stageGestureRef.current;
      if (!sess) return;

      if (sess.type === 'pinch' && stagePointersRef.current.size >= 2) {
        const pts = Array.from(stagePointersRef.current.values());
        const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX = (pts[0].x + pts[1].x) * 0.5;
        const midY = (pts[0].y + pts[1].y) * 0.5;

        const nextZoom = clamp(sess.startZoom * (dist / sess.startDist), 1, 4);
        const w = Math.max(1, sess.stageRect.width);
        const h = Math.max(1, sess.stageRect.height);

        const startNx = (sess.startMidX - sess.stageRect.left) / w - 0.5;
        const startNy = (sess.startMidY - sess.stageRect.top) / h - 0.5;
        const curNx = (midX - sess.stageRect.left) / w - 0.5;
        const curNy = (midY - sess.stageRect.top) / h - 0.5;

        const ratio = nextZoom / sess.startZoom;
        const rawPanX = curNx - (startNx - sess.startPanX) * ratio;
        const rawPanY = curNy - (startNy - sess.startPanY) * ratio;

        applyMediaTransformDirect({
          zoom: nextZoom,
          panX: clampPanForZoom(rawPanX, nextZoom),
          panY: clampPanForZoom(rawPanY, nextZoom),
          mirror: liveTransformRef.current.mirror,
        });
        return;
      }

      if (sess.type === 'jog' && e.pointerId === sess.pointerId) {
        const dx = e.clientX - sess.startX;
        if (Math.abs(dx) > 3) sess.moved = true;
        // 1px = 0.015s (approx 66px per second), smooth fine jog
        const deltaSec = dx * 0.015;
        const nextSec = clamp(sess.startTime + deltaSec, 0, sess.duration);
        scrubToVideoTime(nextSec);
        if (jogBadgeRef.current) {
          jogBadgeRef.current.textContent = `${formatTime(nextSec)} (${formatSignedDelta(nextSec - sess.startTime)})`;
          jogBadgeRef.current.style.opacity = '1';
        }
        return;
      }

      if (sess.type === 'pip-move' && e.pointerId === sess.pointerId) {
        const dx = e.clientX - sess.startClientX;
        const dy = e.clientY - sess.startClientY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) sess.moved = true;
        if (!sess.moved) return;

        const snapped = computeSnappedPos(
          sess.startRect.left + dx,
          sess.startRect.top + dy,
          sess.startRect.width,
          sess.startRect.height,
          sess.vp,
        );
        sess.currentRect = { ...sess.startRect, left: snapped.left, top: snapped.top };
        const el = containerRef.current;
        if (el) {
          el.style.transform = `translate3d(${snapped.left - sess.startRect.left}px, ${snapped.top - sess.startRect.top}px, 0)`;
        }
        return;
      }

      if (sess.type === 'pan' && e.pointerId === sess.pointerId) {
        const dx = e.clientX - sess.startX;
        const dy = e.clientY - sess.startY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) sess.moved = true;
        const cur = liveTransformRef.current;
        if (cur.zoom <= 1.01) return;
        const nextPanX = clampPanForZoom(sess.startPanX + dx / sess.stageW, cur.zoom);
        const nextPanY = clampPanForZoom(sess.startPanY + dy / sess.stageH, cur.zoom);
        applyMediaTransformDirect({
          zoom: cur.zoom,
          panX: nextPanX,
          panY: nextPanY,
          mirror: cur.mirror,
        });
      }
    },
    [applyMediaTransformDirect, scrubToVideoTime],
  );

  const handleStagePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const stage = mediaStageRef.current;
      if (stage && stage.hasPointerCapture(e.pointerId)) {
        stage.releasePointerCapture(e.pointerId);
      }
      stagePointersRef.current.delete(e.pointerId);

      const sess = stageGestureRef.current;
      if (!sess) return;

      if (sess.type === 'pinch') {
        if (stagePointersRef.current.size < 2) {
          stageGestureRef.current = null;
          setActiveGesture('none');
          commitTransformDebounced(liveTransformRef.current, true);
        }
        return;
      }

      if ('pointerId' in sess && sess.pointerId !== e.pointerId) return;
      stageGestureRef.current = null;
      setActiveGesture('none');

      if (sess.type === 'jog') {
        if (jogBadgeRef.current) jogBadgeRef.current.style.opacity = '0';
        return;
      }

      if (sess.type === 'pip-move') {
        applyPipRectDirect(sess.currentRect);
        if (sess.moved) {
          commitPipRectToStore(sess.currentRect, sess.vp, false);
          return;
        }
      }

      if (sess.type === 'pan' && sess.moved) {
        if (liveTransformRef.current.zoom > 1.01) {
          commitTransformDebounced(liveTransformRef.current, true);
        }
        return;
      }

      // Tap / Click (no drag): detect double-tap/double-click zoom-to-point vs single-click play/pause
      const now = performance.now();
      const prevTap = lastTapRef.current;
      if (
        prevTap &&
        now - prevTap.time < 280 &&
        Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 28
      ) {
        // Double click / double tap -> zoom to point (1x <-> 2.2x)
        lastTapRef.current = null;
        if (clickToggleTimerRef.current !== null) {
          window.clearTimeout(clickToggleTimerRef.current);
          clickToggleTimerRef.current = null;
        }
        const curZoom = liveTransformRef.current.zoom;
        zoomAtClientPoint(e.clientX, e.clientY, curZoom > 1.15 ? 1 : 2.2, true);
        return;
      }

      lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };

      // Single click on video toggles play/pause (delayed slightly so double-click zoom doesn't flash pause)
      if (refMediaRef.current?.kind === 'video' && refMediaRef.current.mode !== 'ghost') {
        if (clickToggleTimerRef.current !== null) {
          window.clearTimeout(clickToggleTimerRef.current);
        }
        clickToggleTimerRef.current = window.setTimeout(() => {
          clickToggleTimerRef.current = null;
          handleTogglePlay();
        }, 230);
      }
    },
    [applyPipRectDirect, commitPipRectToStore, commitTransformDebounced, handleTogglePlay, zoomAtClientPoint],
  );

  // --- Split Mode Draggable Divider ---

  const beginSplitResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const parent = splitPanelRef.current?.parentElement;
      const vpWidth = parent ? parent.getBoundingClientRect().width : window.innerWidth;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      splitDragRef.current = {
        startX: e.clientX,
        startRatio: splitRatio,
        vpWidth: Math.max(320, vpWidth),
        currentRatio: splitRatio,
      };
      setActiveGesture('split');
    },
    [splitRatio],
  );

  const moveSplitResize = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const sess = splitDragRef.current;
    if (!sess) return;
    const dx = e.clientX - sess.startX;
    const next = clamp(sess.startRatio + dx / sess.vpWidth, SPLIT_MIN_RATIO, SPLIT_MAX_RATIO);
    sess.currentRatio = next;
    if (splitPanelRef.current) {
      splitPanelRef.current.style.width = `${(next * 100).toFixed(2)}%`;
    }
  }, []);

  const endSplitResize = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const sess = splitDragRef.current;
    if (!sess) return;
    splitDragRef.current = null;
    setActiveGesture('none');
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setSplitRatio(sess.currentRatio);
  }, []);

  if (!referenceMedia || !referenceMedia.visible) return null;

  const isVideo = referenceMedia.kind === 'video';
  const isSynced = referenceMedia.syncEnabled && Boolean(activeClipId);
  const isPlayingUI = isSynced ? animPlaying : videoPlaying;
  const duration = isVideo ? (referenceMedia.durationSec ?? animDuration ?? 0) : 0;
  const currentZoom = referenceMedia.zoom;

  const setMode = (mode: ReferenceMediaMode) => onConfigure({ mode, visible: true });

  const nudgeOffset = (delta: number) => {
    const next = Number((referenceMedia.offsetSec + delta).toFixed(2));
    onConfigure({ offsetSec: next });
  };

  const handleSyncHere = () => {
    const video = videoRef.current;
    const animTime = engineRef.current?.getLivePlaybackClock().timeSec ?? useBenchStore.getState().animation.timeSec;
    if (!video || !activeClipId) return;
    const nextOffset = Number((video.currentTime - animTime).toFixed(2));
    onConfigure({ offsetSec: nextOffset, syncEnabled: true });
  };

  const dockToCorner = (corner: ReferencePipCorner) => {
    onConfigure({ pipCorner: corner, pipX: null, pipY: null });
  };

  const resetPipLayout = () => {
    setMinimized(false);
    applyMediaTransformDirect({ zoom: 1, panX: 0, panY: 0, mirror: false });
    onConfigure({
      pipCorner: 'top-right',
      pipScale: 0.34,
      pipHeightRatio: null,
      pipX: null,
      pipY: null,
      pipOpacity: 1,
      zoom: 1,
      panX: 0,
      panY: 0,
      mirror: false,
    });
  };

  const stepZoomButton = (delta: number) => {
    const cur = liveTransformRef.current;
    const nextZoom = clamp(Number((cur.zoom + delta).toFixed(2)), 1, 4);
    const next: MediaTransform = {
      zoom: nextZoom,
      panX: nextZoom <= 1.005 ? 0 : clampPanForZoom(cur.panX, nextZoom),
      panY: nextZoom <= 1.005 ? 0 : clampPanForZoom(cur.panY, nextZoom),
      mirror: cur.mirror,
    };
    applyMediaTransformDirect(next);
    commitTransformDebounced(next, true);
  };

  const resetZoomPan = () => {
    const cur = liveTransformRef.current;
    const next: MediaTransform = { zoom: 1, panX: 0, panY: 0, mirror: cur.mirror };
    applyMediaTransformDirect(next);
    commitTransformDebounced(next, true);
  };

  const iconBtn =
    'flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#464c49] transition-colors hover:bg-[#e4e7e2] hover:text-[#1c1f1e] dark:text-[#b4bcba] dark:hover:bg-[#383e42] dark:hover:text-[#ecefeb]';
  const activeIconBtn =
    'flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#1c6e69]/15 text-[#1c6e69] dark:bg-[#52aaa5]/20 dark:text-[#52aaa5]';

  const renderMediaElement = (interactive: boolean) => {
    const transformCss = buildMediaTransformCss(liveTransformRef.current);
    const isGhost = referenceMedia.mode === 'ghost';
    const mediaCursor = !interactive
      ? ''
      : activeGesture === 'jog'
        ? 'cursor-ew-resize'
        : activeGesture === 'pan' || activeGesture === 'move'
          ? 'cursor-grabbing'
          : currentZoom > 1.01
            ? 'cursor-grab'
            : referenceMedia.mode === 'pip'
              ? 'cursor-grab'
              : 'cursor-pointer';

    return (
      <div
        ref={mediaStageRef}
        onPointerDown={interactive ? handleStagePointerDown : undefined}
        onPointerMove={interactive ? handleStagePointerMove : undefined}
        onPointerUp={interactive ? handleStagePointerUp : undefined}
        onPointerCancel={interactive ? handleStagePointerUp : undefined}
        title={
          !interactive
            ? undefined
            : isVideo
              ? 'Click: play/pause · Scroll/Pinch: zoom · Drag: move/pan · Double-click: 2.2× · Shift+Drag: scrub'
              : 'Scroll/Pinch: zoom · Drag: move/pan · Double-click: 2.2×'
        }
        className={`relative flex h-full w-full items-center justify-center overflow-hidden select-none touch-none ${
          isGhost ? 'bg-transparent' : 'bg-[#121415]'
        } ${mediaCursor}`}
      >
        {isVideo ? (
          <video
            ref={videoRef}
            src={referenceMedia.sourceUrl}
            playsInline
            preload="auto"
            muted={referenceMedia.muted}
            onLoadedMetadata={handleVideoLoadedMetadata}
            onSeeked={flushPendingSeek}
            onPlay={() => setVideoPlaying(true)}
            onPause={() => setVideoPlaying(false)}
            onEnded={() => setVideoPlaying(false)}
            style={{
              opacity: isGhost ? referenceMedia.opacity : 1,
              transform: transformCss,
              transformOrigin: 'center center',
              willChange: 'transform',
            }}
            className="pointer-events-none h-full w-full object-contain"
          />
        ) : (
          <img
            ref={imgRef}
            src={referenceMedia.sourceUrl}
            alt={referenceMedia.name}
            onLoad={handleImageLoad}
            draggable={false}
            style={{
              opacity: isGhost ? referenceMedia.opacity : 1,
              transform: transformCss,
              transformOrigin: 'center center',
              willChange: 'transform',
            }}
            className="pointer-events-none h-full w-full object-contain"
          />
        )}

        {/* Transient zoom readout badge (direct DOM updated) */}
        <div
          ref={zoomBadgeRef}
          style={{ opacity: currentZoom > 1.01 ? 1 : 0 }}
          className="pointer-events-none absolute top-2 right-2 rounded bg-[#181b1d]/85 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#ecefeb] transition-opacity"
        >
          {currentZoom.toFixed(1)}×
        </div>

        {/* Transient jog-scrub readout badge (direct DOM updated) */}
        {isVideo && (
          <div
            ref={jogBadgeRef}
            style={{ opacity: 0 }}
            className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded border border-[#495055] bg-[#181b1d]/92 px-2 py-0.5 font-mono text-[11px] tabular-nums text-[#ecefeb] transition-opacity"
          />
        )}

        {nativePipActive && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#181b1d]/80 text-center">
            <span className="font-mono text-[11px] text-[#b4bcba]">Playing in browser PiP window</span>
          </div>
        )}
      </div>
    );
  };

  const renderVideoTransport = (compact: boolean) => {
    if (!isVideo) return null;
    return (
      <div className="shrink-0 space-y-1 border-t border-[#d4d7d1] bg-[#f7f8f6] px-2 py-1.5 dark:border-[#3d4347] dark:bg-[#2c3033]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleStep(-1)}
            aria-label="Previous frame"
            title="Previous frame"
            className={iconBtn}
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={isPlayingUI ? 'Pause reference' : 'Play reference'}
            title={isPlayingUI ? 'Pause' : 'Play'}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#1c6e69] text-white hover:bg-[#175c58] dark:bg-[#4b9e99] dark:text-[#121616] dark:hover:bg-[#5cb0ab]"
          >
            {isPlayingUI ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => handleStep(1)}
            aria-label="Next frame"
            title="Next frame"
            className={iconBtn}
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>

          <input
            ref={scrubInputRef}
            type="range"
            aria-label="Reference scrub"
            min={0}
            max={Math.max(duration, 0.01)}
            step={0.01}
            defaultValue={0}
            onPointerDown={() => {
              userScrubbingBarRef.current = true;
            }}
            onPointerUp={() => {
              userScrubbingBarRef.current = false;
            }}
            onPointerCancel={() => {
              userScrubbingBarRef.current = false;
            }}
            onBlur={() => {
              userScrubbingBarRef.current = false;
            }}
            onChange={(e) => scrubToVideoTime(Number(e.target.value))}
            className="bench-range min-w-0 flex-1"
          />

          <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
            <span ref={timeCurrentRef}>0.00s</span>
            {!compact && (
              <>
                {' / '}
                <span ref={timeDurationRef}>{formatTime(duration)}</span>
              </>
            )}
          </span>
        </div>

        {/* Synced mode: Offset controls | Unlinked mode: Independent Speed & Loop */}
        {isSynced ? (
          <div className="flex items-center justify-between gap-1.5 text-[10px] text-[#5c625f] dark:text-[#989e9b]">
            <div className="flex items-center gap-1">
              <span className="whitespace-nowrap">Offset</span>
              <button
                type="button"
                onClick={() => nudgeOffset(-0.05)}
                title="Shift reference -0.05s"
                className="rounded border border-[#cfd3cd] px-1.5 py-0.5 font-mono text-[10px] hover:bg-[#e7e9e5] dark:border-[#495055] dark:hover:bg-[#353a3e]"
              >
                −
              </button>
              <span className="min-w-[44px] text-center font-mono tabular-nums text-[#1c1f1e] dark:text-[#ecefeb]">
                {referenceMedia.offsetSec >= 0 ? '+' : ''}
                {referenceMedia.offsetSec.toFixed(2)}s
              </span>
              <button
                type="button"
                onClick={() => nudgeOffset(0.05)}
                title="Shift reference +0.05s"
                className="rounded border border-[#cfd3cd] px-1.5 py-0.5 font-mono text-[10px] hover:bg-[#e7e9e5] dark:border-[#495055] dark:hover:bg-[#353a3e]"
              >
                +
              </button>
            </div>
            <button
              type="button"
              onClick={handleSyncHere}
              title="Lock current reference frame to current 3D animation frame"
              className="flex items-center gap-1 rounded border border-[#1c6e69]/50 px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-[#1c6e69] hover:bg-[#1c6e69]/10 dark:border-[#52aaa5]/50 dark:text-[#52aaa5] dark:hover:bg-[#52aaa5]/15"
            >
              <Crosshair className="h-3 w-3" />
              <span>Sync here</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-1.5 text-[10px] text-[#5c625f] dark:text-[#989e9b]">
            <div className="flex items-center gap-1">
              {FREE_SPEED_PRESETS.map((spd) => {
                const active = Math.abs(freeSpeed - spd) < 0.01;
                return (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => {
                      setFreeSpeed(spd);
                      if (videoRef.current) videoRef.current.playbackRate = spd;
                    }}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] tabular-nums transition-colors ${
                      active
                        ? 'border-[#1c6e69] bg-[#1c6e69]/15 font-medium text-[#1c6e69] dark:border-[#52aaa5] dark:bg-[#52aaa5]/20 dark:text-[#52aaa5]'
                        : 'border-[#cfd3cd] hover:bg-[#e7e9e5] dark:border-[#495055] dark:hover:bg-[#353a3e]'
                    }`}
                  >
                    {spd}×
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setFreeLoop((v) => !v)}
              title={freeLoop ? 'Looping enabled' : 'Looping disabled'}
              className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${
                freeLoop
                  ? 'border-[#1c6e69]/60 text-[#1c6e69] dark:border-[#52aaa5]/60 dark:text-[#52aaa5]'
                  : 'border-[#cfd3cd] text-[#5c625f] dark:border-[#495055] dark:text-[#989e9b]'
              }`}
            >
              <Repeat className="h-3 w-3" />
              <span>Loop</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  // =========================================================================
  // GHOST MODE: Full-viewport translucent overlay with click-through OR Align
  // =========================================================================
  if (referenceMedia.mode === 'ghost') {
    return (
      <>
        <div
          aria-label="Reference ghost overlay"
          className={`absolute inset-0 z-10 overflow-hidden ${
            ghostAlignMode ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          {renderMediaElement(ghostAlignMode)}
        </div>

        <div className="pointer-events-auto absolute top-3 right-3 z-20 flex max-w-[calc(100%-24px)] flex-wrap items-center gap-1.5 rounded-md border border-[#cfd3cd] bg-[#f7f8f6]/95 px-2 py-1 shadow-sm dark:border-[#495055] dark:bg-[#2c3033]/95">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setMode('split')}
              aria-label="Split view"
              title="Side-by-side split"
              className={iconBtn}
            >
              <Columns2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setMode('pip')}
              aria-label="PiP view"
              title="Floating picture-in-picture"
              className={iconBtn}
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setMode('ghost')}
              aria-label="Ghost view"
              title="Translucent ghost overlay"
              className={activeIconBtn}
            >
              <Ghost className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setGhostAlignMode((v) => !v)}
            title={
              ghostAlignMode
                ? 'Lock ghost overlay (click-through to 3D viewport)'
                : 'Align ghost overlay (drag to pan, scroll/pinch to zoom)'
            }
            className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              ghostAlignMode
                ? 'border-[#1c6e69] bg-[#1c6e69] text-white dark:border-[#4b9e99] dark:bg-[#4b9e99] dark:text-[#121616]'
                : 'border-[#cfd3cd] text-[#464c49] hover:bg-[#e7e9e5] dark:border-[#495055] dark:text-[#b4bcba] dark:hover:bg-[#353a3e]'
            }`}
          >
            {ghostAlignMode ? <Lock className="h-3 w-3" /> : <Move className="h-3 w-3" />}
            <span>{ghostAlignMode ? 'Lock' : 'Align'}</span>
          </button>

          <label className="flex items-center gap-1.5 text-[11px] text-[#464c49] dark:text-[#b4bcba]">
            <input
              type="range"
              aria-label="Ghost opacity"
              min={0.05}
              max={0.9}
              step={0.05}
              value={referenceMedia.opacity}
              onChange={(e) => onConfigure({ opacity: Number(e.target.value) })}
              className="bench-range w-20"
            />
            <span className="w-7 font-mono text-[10px] tabular-nums">
              {Math.round(referenceMedia.opacity * 100)}%
            </span>
          </label>

          <button
            type="button"
            onClick={() => onConfigure({ mirror: !referenceMedia.mirror })}
            aria-label="Mirror reference"
            title="Mirror horizontally"
            className={referenceMedia.mirror ? activeIconBtn : iconBtn}
          >
            <FlipHorizontal2 className="h-3.5 w-3.5" />
          </button>

          {currentZoom > 1.01 && (
            <button
              type="button"
              onClick={resetZoomPan}
              aria-label="Reset zoom"
              title="Reset zoom & pan"
              className={iconBtn}
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}

          {isVideo && (
            <>
              <button
                type="button"
                onClick={() => onConfigure({ syncEnabled: !referenceMedia.syncEnabled })}
                aria-label={referenceMedia.syncEnabled ? 'Disable timeline sync' : 'Enable timeline sync'}
                title={referenceMedia.syncEnabled ? 'Synced to timeline' : 'Free playback'}
                className={referenceMedia.syncEnabled ? activeIconBtn : iconBtn}
              >
                {referenceMedia.syncEnabled ? <Link2 className="h-3.5 w-3.5" /> : <Link2Off className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => onConfigure({ muted: !referenceMedia.muted })}
                aria-label={referenceMedia.muted ? 'Unmute reference' : 'Mute reference'}
                title={referenceMedia.muted ? 'Muted' : 'Audio on'}
                className={iconBtn}
              >
                {referenceMedia.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => onConfigure({ visible: false })}
            aria-label="Hide reference"
            title="Hide reference"
            className={iconBtn}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </>
    );
  }

  // =========================================================================
  // SPLIT MODE: Resizable side-by-side comparison pane
  // =========================================================================
  if (referenceMedia.mode === 'split') {
    return (
      <section
        ref={splitPanelRef}
        aria-label="Reference media split pane"
        style={{ width: `${(splitRatio * 100).toFixed(2)}%` }}
        className="pointer-events-auto absolute top-0 bottom-0 left-0 z-10 flex min-w-[240px] max-w-[68%] flex-col border-r border-[#cfd3cd] bg-[#f7f8f6] dark:border-[#495055] dark:bg-[#2c3033]"
      >
        <header className="flex h-9 shrink-0 items-center justify-between gap-1.5 border-b border-[#d4d7d1] px-2 dark:border-[#3d4347]">
          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setMode('split')}
              aria-label="Split view"
              title="Side-by-side split"
              className={activeIconBtn}
            >
              <Columns2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setMode('pip')}
              aria-label="PiP view"
              title="Floating picture-in-picture"
              className={iconBtn}
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setMode('ghost')}
              aria-label="Ghost view"
              title="Translucent ghost overlay"
              className={iconBtn}
            >
              <Ghost className="h-3.5 w-3.5" />
            </button>
            <span
              title={referenceMedia.name}
              className="ml-1 truncate text-[11px] font-medium text-[#1c1f1e] dark:text-[#ecefeb]"
            >
              {referenceMedia.name}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {isVideo && (
              <>
                <button
                  type="button"
                  onClick={() => onConfigure({ syncEnabled: !referenceMedia.syncEnabled })}
                  aria-label={referenceMedia.syncEnabled ? 'Disable timeline sync' : 'Enable timeline sync'}
                  title={referenceMedia.syncEnabled ? 'Synced to timeline' : 'Free playback'}
                  className={referenceMedia.syncEnabled ? activeIconBtn : iconBtn}
                >
                  {referenceMedia.syncEnabled ? (
                    <Link2 className="h-3.5 w-3.5" />
                  ) : (
                    <Link2Off className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onConfigure({ muted: !referenceMedia.muted })}
                  aria-label={referenceMedia.muted ? 'Unmute reference' : 'Mute reference'}
                  title={referenceMedia.muted ? 'Muted' : 'Audio on'}
                  className={iconBtn}
                >
                  {referenceMedia.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => onConfigure({ mirror: !referenceMedia.mirror })}
              aria-label="Mirror reference"
              title="Mirror horizontally"
              className={referenceMedia.mirror ? activeIconBtn : iconBtn}
            >
              <FlipHorizontal2 className="h-3.5 w-3.5" />
            </button>
            {currentZoom > 1.01 && (
              <button
                type="button"
                onClick={resetZoomPan}
                aria-label="Reset zoom"
                title="Reset zoom & pan"
                className={iconBtn}
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onClear}
              aria-label="Close reference"
              title="Close reference"
              className={iconBtn}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        <div className="relative min-h-0 flex-1">{renderMediaElement(true)}</div>

        {renderVideoTransport(false)}

        {/* Precision right-edge split divider drag handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize reference split pane"
          title="Drag to resize · Double-click to reset"
          onPointerDown={beginSplitResize}
          onPointerMove={moveSplitResize}
          onPointerUp={endSplitResize}
          onPointerCancel={endSplitResize}
          onDoubleClick={() => {
            setSplitRatio(SPLIT_DEFAULT_RATIO);
            if (splitPanelRef.current) {
              splitPanelRef.current.style.width = `${(SPLIT_DEFAULT_RATIO * 100).toFixed(2)}%`;
            }
          }}
          className="group absolute inset-y-0 -right-1.5 z-20 w-3 cursor-col-resize select-none touch-none"
        >
          <div
            className={`mx-auto h-full w-[2px] transition-colors ${
              activeGesture === 'split'
                ? 'bg-[#1c6e69] dark:bg-[#52aaa5]'
                : 'bg-transparent group-hover:bg-[#1c6e69]/60 dark:group-hover:bg-[#52aaa5]/60'
            }`}
          />
        </div>
      </section>
    );
  }

  // =========================================================================
  // REAL PiP MODE: Free-drag (title OR body), 8-way resize, pinch/wheel zoom,
  // pan, Shift+drag jog-scrub, double-click zoom, tune drawer, browser PiP
  // =========================================================================
  const rect = computePipRectFromState(referenceMedia, viewportSize, minimized);
  const compactPip = rect.width < 320;
  const activeDragBorder =
    activeGesture === 'move' || activeGesture === 'resize'
      ? 'border-[#1c6e69] dark:border-[#52aaa5]'
      : 'border-[#cfd3cd] dark:border-[#495055]';

  return (
    <section
      ref={containerRef}
      aria-label="Reference media PiP"
      style={{
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        opacity: referenceMedia.pipOpacity,
        willChange: 'transform',
      }}
      className={`pointer-events-auto absolute z-20 flex flex-col overflow-visible rounded-md border bg-[#f7f8f6] shadow-lg dark:bg-[#2c3033] ${activeDragBorder}`}
    >
      {/* Inner clipped frame */}
      <div className="flex h-full w-full flex-col overflow-hidden rounded-[5px]">
        {/* Draggable header bar */}
        <header
          onPointerDown={beginPipHeaderDrag}
          onPointerMove={handlePipChromePointerMove}
          onPointerUp={handlePipChromePointerUp}
          onPointerCancel={handlePipChromePointerUp}
          onDoubleClick={() => setMinimized((v) => !v)}
          className={`flex h-9 shrink-0 items-center justify-between gap-1 border-b border-[#d4d7d1] bg-[#f7f8f6] px-1.5 select-none touch-none dark:border-[#3d4347] dark:bg-[#2c3033] ${
            activeGesture === 'move' ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex min-w-0 items-center gap-0.5">
            <span
              title="Drag to move · Double-click to collapse"
              className="flex h-6 w-5 shrink-0 items-center justify-center text-[#78807c] dark:text-[#7c8488]"
            >
              <GripHorizontal className="h-3.5 w-3.5" />
            </span>

            <button
              type="button"
              onClick={() => setMode('split')}
              aria-label="Split view"
              title="Side-by-side split"
              className={iconBtn}
            >
              <Columns2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setMode('pip')}
              aria-label="PiP view"
              title="Floating picture-in-picture"
              className={activeIconBtn}
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setMode('ghost')}
              aria-label="Ghost view"
              title="Translucent ghost overlay"
              className={iconBtn}
            >
              <Ghost className="h-3.5 w-3.5" />
            </button>

            {!compactPip && (
              <span
                title={referenceMedia.name}
                className="ml-1 min-w-0 truncate text-[11px] font-medium text-[#1c1f1e] dark:text-[#ecefeb]"
              >
                {referenceMedia.name}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {isVideo && (
              <>
                <button
                  type="button"
                  onClick={() => onConfigure({ syncEnabled: !referenceMedia.syncEnabled })}
                  aria-label={referenceMedia.syncEnabled ? 'Disable timeline sync' : 'Enable timeline sync'}
                  title={
                    referenceMedia.syncEnabled
                      ? 'Linked to 3D timeline (click for free playback)'
                      : 'Free playback (click to sync to 3D timeline)'
                  }
                  className={referenceMedia.syncEnabled ? activeIconBtn : iconBtn}
                >
                  {referenceMedia.syncEnabled ? (
                    <Link2 className="h-3.5 w-3.5" />
                  ) : (
                    <Link2Off className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onConfigure({ muted: !referenceMedia.muted })}
                  aria-label={referenceMedia.muted ? 'Unmute reference' : 'Mute reference'}
                  title={referenceMedia.muted ? 'Muted' : 'Audio on'}
                  className={iconBtn}
                >
                  {referenceMedia.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => onConfigure({ mirror: !referenceMedia.mirror })}
              aria-label="Mirror reference"
              title="Mirror horizontally"
              className={referenceMedia.mirror ? activeIconBtn : iconBtn}
            >
              <FlipHorizontal2 className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setShowTuneDrawer((v) => !v)}
              aria-label="PiP display controls"
              title="Opacity, zoom & corner snap"
              className={showTuneDrawer ? activeIconBtn : iconBtn}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>

            {isVideo && nativePipSupported && (
              <button
                type="button"
                onClick={() => void handleToggleNativePip()}
                aria-label="Pop out to browser PiP window"
                title={nativePipActive ? 'Return from browser PiP' : 'Pop out to system floating PiP'}
                className={nativePipActive ? activeIconBtn : iconBtn}
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setMinimized((v) => !v)}
              aria-label={minimized ? 'Expand PiP' : 'Collapse PiP'}
              title={minimized ? 'Expand' : 'Collapse'}
              className={iconBtn}
            >
              {minimized ? <Maximize2 className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={onClear}
              aria-label="Close reference"
              title="Close reference"
              className={iconBtn}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {/* Collapsible Tune Drawer: Opacity, Zoom, Corner Snap, Reset */}
        {!minimized && showTuneDrawer && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#d4d7d1] bg-[#eff1ed] px-2 py-1.5 text-[10px] dark:border-[#3d4347] dark:bg-[#262a2d]">
            <label className="flex items-center gap-1.5 text-[#464c49] dark:text-[#b4bcba]">
              <span>Opacity</span>
              <input
                type="range"
                aria-label="PiP opacity"
                min={0.25}
                max={1}
                step={0.05}
                value={referenceMedia.pipOpacity}
                onChange={(e) => onConfigure({ pipOpacity: Number(e.target.value) })}
                className="bench-range w-16"
              />
              <span className="w-7 font-mono tabular-nums">{Math.round(referenceMedia.pipOpacity * 100)}%</span>
            </label>

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => stepZoomButton(-0.25)}
                aria-label="Zoom out"
                title="Zoom out"
                className="flex h-6 w-6 items-center justify-center rounded text-[#464c49] hover:bg-[#e1e4df] dark:text-[#b4bcba] dark:hover:bg-[#353a3e]"
              >
                <ZoomOut className="h-3 w-3" />
              </button>
              <span className="min-w-[30px] text-center font-mono tabular-nums text-[#1c1f1e] dark:text-[#ecefeb]">
                {currentZoom.toFixed(1)}×
              </span>
              <button
                type="button"
                onClick={() => stepZoomButton(0.25)}
                aria-label="Zoom in"
                title="Zoom in"
                className="flex h-6 w-6 items-center justify-center rounded text-[#464c49] hover:bg-[#e1e4df] dark:text-[#b4bcba] dark:hover:bg-[#353a3e]"
              >
                <ZoomIn className="h-3 w-3" />
              </button>
            </div>

            <div className="flex items-center gap-0.5">
              {(
                [
                  ['top-left', 'TL'],
                  ['top-right', 'TR'],
                  ['bottom-left', 'BL'],
                  ['bottom-right', 'BR'],
                ] as const
              ).map(([corner, label]) => (
                <button
                  key={corner}
                  type="button"
                  onClick={() => dockToCorner(corner)}
                  title={`Snap to ${corner.replace('-', ' ')}`}
                  className="rounded border border-[#cfd3cd] px-1 py-0.5 font-mono text-[9px] text-[#464c49] hover:bg-[#e1e4df] dark:border-[#495055] dark:text-[#b4bcba] dark:hover:bg-[#353a3e]"
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={resetPipLayout}
                aria-label="Reset PiP layout"
                title="Reset size, position & zoom"
                className="ml-0.5 flex h-6 w-6 items-center justify-center rounded border border-[#cfd3cd] text-[#464c49] hover:bg-[#e1e4df] dark:border-[#495055] dark:text-[#b4bcba] dark:hover:bg-[#353a3e]"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}

        {/* Media Viewport */}
        {!minimized && <div className="relative min-h-0 flex-1">{renderMediaElement(true)}</div>}

        {/* Transport bar */}
        {!minimized && renderVideoTransport(compactPip)}
      </div>

      {/* 8-Way Resize Handles (edges + corners, Shift unlocks aspect ratio) */}
      {!minimized && (
        <>
          <div
            onPointerDown={(e) => beginPipResize('n', e)}
            onPointerMove={handlePipChromePointerMove}
            onPointerUp={handlePipChromePointerUp}
            onPointerCancel={handlePipChromePointerUp}
            className="absolute -top-1.5 right-3 left-3 h-3 cursor-ns-resize touch-none"
          />
          <div
            onPointerDown={(e) => beginPipResize('s', e)}
            onPointerMove={handlePipChromePointerMove}
            onPointerUp={handlePipChromePointerUp}
            onPointerCancel={handlePipChromePointerUp}
            className="absolute right-3 -bottom-1.5 left-3 h-3 cursor-ns-resize touch-none"
          />
          <div
            onPointerDown={(e) => beginPipResize('w', e)}
            onPointerMove={handlePipChromePointerMove}
            onPointerUp={handlePipChromePointerUp}
            onPointerCancel={handlePipChromePointerUp}
            className="absolute top-3 bottom-3 -left-1.5 w-3 cursor-ew-resize touch-none"
          />
          <div
            onPointerDown={(e) => beginPipResize('e', e)}
            onPointerMove={handlePipChromePointerMove}
            onPointerUp={handlePipChromePointerUp}
            onPointerCancel={handlePipChromePointerUp}
            className="absolute top-3 -right-1.5 bottom-3 w-3 cursor-ew-resize touch-none"
          />

          <div
            onPointerDown={(e) => beginPipResize('nw', e)}
            onPointerMove={handlePipChromePointerMove}
            onPointerUp={handlePipChromePointerUp}
            onPointerCancel={handlePipChromePointerUp}
            title="Resize (hold Shift for free aspect)"
            className="absolute -top-2 -left-2 h-4 w-4 cursor-nwse-resize touch-none"
          />
          <div
            onPointerDown={(e) => beginPipResize('ne', e)}
            onPointerMove={handlePipChromePointerMove}
            onPointerUp={handlePipChromePointerUp}
            onPointerCancel={handlePipChromePointerUp}
            title="Resize (hold Shift for free aspect)"
            className="absolute -top-2 -right-2 h-4 w-4 cursor-nesw-resize touch-none"
          />
          <div
            onPointerDown={(e) => beginPipResize('sw', e)}
            onPointerMove={handlePipChromePointerMove}
            onPointerUp={handlePipChromePointerUp}
            onPointerCancel={handlePipChromePointerUp}
            title="Resize (hold Shift for free aspect)"
            className="absolute -bottom-2 -left-2 h-4 w-4 cursor-nesw-resize touch-none"
          />
          <div
            onPointerDown={(e) => beginPipResize('se', e)}
            onPointerMove={handlePipChromePointerMove}
            onPointerUp={handlePipChromePointerUp}
            onPointerCancel={handlePipChromePointerUp}
            title="Resize (hold Shift for free aspect)"
            className="group absolute -right-2 -bottom-2 flex h-4 w-4 cursor-nwse-resize items-end justify-end p-1 touch-none"
          >
            <svg
              viewBox="0 0 10 10"
              className="h-2.5 w-2.5 text-[#78807c] transition-colors group-hover:text-[#1c6e69] dark:text-[#7c8488] dark:group-hover:text-[#52aaa5]"
              aria-hidden="true"
            >
              <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </div>
        </>
      )}
    </section>
  );
}
