import { type PointerEvent, type ReactNode, useRef, useState } from 'react';
import {
  clampSidebarWidth,
  DESKTOP_SIDEBAR_DEFAULT_WIDTH,
  DESKTOP_SIDEBAR_MAX_WIDTH,
  DESKTOP_SIDEBAR_MIN_WIDTH,
  useBenchStore,
} from '../core';

interface SidePanelProps {
  children: ReactNode;
  onWidthChange?: () => void;
}

const MIN_VIEWPORT_WIDTH = 360;

export function SidePanel({ children, onWidthChange }: SidePanelProps) {
  const desktopPanelOpen = useBenchStore((s) => s.desktopPanelOpen);
  const desktopPanelWidth = useBenchStore((s) => s.desktopPanelWidth);
  const setDesktopPanelWidth = useBenchStore((s) => s.setDesktopPanelWidth);

  const [isDragging, setIsDragging] = useState(false);
  const dragStartX = useRef(0);
  const dragStartWidth = useRef(desktopPanelWidth);

  if (!desktopPanelOpen) return null;

  const computeEffectiveWidth = (desired: number): number => {
    const maxForWindow = Math.max(
      DESKTOP_SIDEBAR_MIN_WIDTH,
      Math.min(DESKTOP_SIDEBAR_MAX_WIDTH, window.innerWidth - MIN_VIEWPORT_WIDTH),
    );
    return Math.round(Math.min(maxForWindow, Math.max(DESKTOP_SIDEBAR_MIN_WIDTH, desired)));
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragStartX.current = e.clientX;
    dragStartWidth.current = desktopPanelWidth;
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    const deltaX = dragStartX.current - e.clientX;
    const nextWidth = computeEffectiveWidth(dragStartWidth.current + deltaX);
    if (nextWidth !== desktopPanelWidth) {
      setDesktopPanelWidth(nextWidth);
      onWidthChange?.();
    }
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    setIsDragging(false);
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    onWidthChange?.();
  };

  const handleResetWidth = () => {
    setDesktopPanelWidth(clampSidebarWidth(DESKTOP_SIDEBAR_DEFAULT_WIDTH));
    onWidthChange?.();
  };

  return (
    <aside
      aria-label="Controls"
      style={{ width: `${desktopPanelWidth}px` }}
      className="relative hidden h-full shrink-0 flex-col border-l border-[#d4d7d1] bg-[#f7f8f6] md:flex dark:border-[#3d4347] dark:bg-[#2c3033]"
    >
      {/* Precision left-edge resize handle (8px hit target, subtle 2px guide line) */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        aria-valuemin={DESKTOP_SIDEBAR_MIN_WIDTH}
        aria-valuemax={DESKTOP_SIDEBAR_MAX_WIDTH}
        aria-valuenow={desktopPanelWidth}
        title="Drag to resize · Double-click to reset"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={handleResetWidth}
        className="group absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize select-none"
      >
        <div
          className={`mx-auto h-full w-[2px] transition-colors ${
            isDragging
              ? 'bg-[#1c6e69] dark:bg-[#52aaa5]'
              : 'bg-transparent group-hover:bg-[#1c6e69]/55 dark:group-hover:bg-[#52aaa5]/55'
          }`}
        />
      </div>

      <div className="bench-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden">{children}</div>
    </aside>
  );
}
