import { type PointerEvent, type ReactNode, type RefObject, useRef } from 'react';
import { ChevronUp, ChevronDown, Loader2 } from 'lucide-react';
import { useBenchStore } from '../core';
import type { VrmBenchEngine } from '../engine';
import { useAdaptiveSheetTint } from './useAdaptiveSheetTint';

interface BottomSheetProps {
  children: ReactNode;
  engineRef: RefObject<VrmBenchEngine | null>;
  engineReady: boolean;
}

const DRAG_ACTIVATION_PX = 14;
const SWIPE_COMMIT_PX = 32;
const FLICK_VELOCITY_PX_MS = 0.25;

export function BottomSheet({ children, engineRef, engineReady }: BottomSheetProps) {
  const sheetOpen = useBenchStore((s) => s.sheetOpen);
  const setSheetOpen = useBenchStore((s) => s.setSheetOpen);
  const theme = useBenchStore((s) => s.theme);
  const model = useBenchStore((s) => s.model);
  const models = useBenchStore((s) => s.models);
  const animation = useBenchStore((s) => s.animation);
  const loadStatus = useBenchStore((s) => s.loadStatus);
  const activeTab = useBenchStore((s) => s.activeTab);
  const isModelLoading = loadStatus.phase === 'downloading' || loadStatus.phase === 'parsing';

  const activeClip = animation.clips.find((c) => c.id === animation.activeClipId) ?? null;
  const handleSummary = activeClip
    ? model
      ? `${activeClip.name} · ${animation.timeSec.toFixed(1)}s`
      : activeClip.name
    : animation.layers.length > 0
      ? `${animation.layers.length} layer${animation.layers.length > 1 ? 's' : ''}`
      : model
        ? model.title
        : models.length > 0
          ? `${models.length} model${models.length > 1 ? 's' : ''}`
          : null;

  const sheetRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    isDragging: boolean;
  } | null>(null);
  const lastPointerHandledMsRef = useRef<number>(0);

  useAdaptiveSheetTint({
    sheetRef,
    engineRef,
    theme,
    sheetOpen,
    engineReady,
  });

  const clearDragTransform = () => {
    const el = sheetRef.current;
    if (!el) return;
    el.style.transition = '';
    el.style.transform = '';
  };

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    gestureRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      isDragging: false,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const g = gestureRef.current;
    const sheetEl = sheetRef.current;
    if (!g || g.pointerId !== e.pointerId || !sheetEl) return;

    const deltaY = e.clientY - g.startY;
    const deltaX = e.clientX - g.startX;

    if (!g.isDragging) {
      // Only enter interactive drag once vertical intent in a valid direction is unambiguous.
      // Normal finger taps with small XY jitter never flash or hijack the sheet transform.
      const validDirection = sheetOpen ? deltaY > DRAG_ACTIVATION_PX : deltaY < -DRAG_ACTIVATION_PX;
      if (!validDirection || Math.abs(deltaY) < Math.abs(deltaX)) {
        return;
      }
      g.isDragging = true;
      sheetEl.style.transition = 'none';
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture is unsupported on synthetic pointer events
      }
    }

    if (sheetOpen) {
      const clamped = Math.max(0, deltaY);
      sheetEl.style.transform = `translate3d(0, ${clamped}px, 0)`;
    } else {
      const clamped = Math.min(0, deltaY);
      sheetEl.style.transform = `translate3d(0, calc(100% - 52px - var(--safe-bottom) + ${clamped}px), 0)`;
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gestureRef.current = null;
    clearDragTransform();

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const deltaY = e.clientY - g.startY;
    const totalDist = Math.hypot(e.clientX - g.startX, deltaY);
    const dt = Math.max(1, performance.now() - g.startTime);
    const velocityY = deltaY / dt;

    lastPointerHandledMsRef.current = performance.now();

    if (!g.isDragging) {
      // Generous tap tolerance for thumb taps near the bottom bezel
      if (totalDist <= 22) {
        setSheetOpen(!sheetOpen);
      }
      return;
    }

    if (!sheetOpen && (deltaY < -SWIPE_COMMIT_PX || velocityY < -FLICK_VELOCITY_PX_MS)) {
      setSheetOpen(true);
    } else if (sheetOpen && (deltaY > SWIPE_COMMIT_PX || velocityY > FLICK_VELOCITY_PX_MS)) {
      setSheetOpen(false);
    }
  };

  const handlePointerCancel = (e: PointerEvent<HTMLButtonElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gestureRef.current = null;
    clearDragTransform();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleClick = () => {
    // Keyboard / assistive activation only; pointer taps are already handled cleanly on pointerup
    if (performance.now() - lastPointerHandledMsRef.current < 450) {
      return;
    }
    setSheetOpen(!sheetOpen);
  };

  return (
    <div
      ref={sheetRef}
      data-adaptive-sheet="true"
      className={`mobile-adaptive-sheet fixed inset-x-0 bottom-0 z-30 flex max-h-[68dvh] flex-col rounded-t-xl border-t pb-[var(--safe-bottom)] md:hidden ${
        sheetOpen ? 'translate-y-0' : 'translate-y-[calc(100%-52px-var(--safe-bottom))]'
      }`}
    >
      {/* Layer 2 backing on handle bar keeps summary text & chevron readable over any backdrop */}
      <button
        type="button"
        aria-expanded={sheetOpen}
        aria-label={sheetOpen ? 'Collapse controls' : 'Expand controls'}
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        className="sheet-row flex h-[52px] w-full shrink-0 cursor-grab touch-none select-none flex-col items-center justify-center rounded-t-xl px-4 text-left focus:outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1c6e69] active:cursor-grabbing dark:focus-visible:outline-[#52aaa5]"
      >
        <div className="mb-1.5 h-1 w-9 rounded-full bg-[#9ca39d] dark:bg-[#6a7277]" />
        <div className="flex w-full items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <span className="font-semibold text-[#1c1f1e] dark:text-[#ecefeb] whitespace-nowrap">
              Controls
            </span>
            {!sheetOpen && handleSummary && (
              <>
                <span className="sheet-muted" aria-hidden="true">
                  ·
                </span>
                <span className="sheet-muted truncate font-mono text-[11px] tabular-nums">
                  {handleSummary}
                </span>
              </>
            )}
            {sheetOpen && isModelLoading && activeTab !== 'model' && (
              <>
                <span className="sheet-muted" aria-hidden="true">
                  ·
                </span>
                <span className="sheet-muted flex min-w-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#1c6e69] dark:text-[#52aaa5]" />
                  <span className="truncate">{loadStatus.label || 'Opening…'}</span>
                </span>
              </>
            )}
          </div>
          {sheetOpen ? (
            <ChevronDown className="sheet-muted h-4 w-4 shrink-0" />
          ) : (
            <ChevronUp className="sheet-muted h-4 w-4 shrink-0" />
          )}
        </div>
      </button>

      {/* Scrollable sheet contents — transparent container reveals Layer 1 sheet surface between rows */}
      <div className="flex-1 overflow-y-auto overscroll-contain border-t border-[#cfd3cd]/80 dark:border-[#3f464b]/80">
        {children}
      </div>
    </div>
  );
}
