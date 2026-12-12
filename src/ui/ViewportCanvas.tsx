import { type DragEvent, type RefObject, useState } from 'react';
import { FolderOpen, AlertCircle, X, Download, RotateCcw, Layers } from 'lucide-react';
import { useBenchStore, type ReferenceMediaPatch } from '../core';
import type { VrmBenchEngine } from '../engine';
import { ReferenceOverlay } from './ReferenceOverlay';

interface ViewportCanvasProps {
  mountRef: RefObject<HTMLDivElement | null>;
  engineRef: RefObject<VrmBenchEngine | null>;
  engineReady: boolean;
  onOpenFilePicker: () => void;
  onDropFile: (file: File) => void;
  onLoadSample: () => void;
  onOpenLibrary: () => void;
  onDismissError: () => void;
  onReset: () => void;
  onConfigureReference: (patch: ReferenceMediaPatch) => void;
  onClearReference: () => void;
  onScrubAnimation: (timeSec: number) => void;
  onPlayAnimation: () => void;
  onPauseAnimation: () => void;
  onStepAnimation: (frames: number) => void;
}

export function ViewportCanvas({
  mountRef,
  engineRef,
  engineReady,
  onOpenFilePicker,
  onDropFile,
  onLoadSample,
  onOpenLibrary,
  onDismissError,
  onReset,
  onConfigureReference,
  onClearReference,
  onScrubAnimation,
  onPlayAnimation,
  onPauseAnimation,
  onStepAnimation,
}: ViewportCanvasProps) {
  const model = useBenchStore((s) => s.model);
  const models = useBenchStore((s) => s.models);
  const loadStatus = useBenchStore((s) => s.loadStatus);
  const showFps = useBenchStore((s) => s.showFps);
  const perf = useBenchStore((s) => s.perf);
  const sampleCached = useBenchStore((s) => s.sampleCached);
  const webglUnavailable = useBenchStore((s) => s.webglUnavailable);
  const sheetOpen = useBenchStore((s) => s.sheetOpen);
  const referenceMedia = useBenchStore((s) => s.referenceMedia);
  const canvasMode = useBenchStore((s) => s.inspect.canvasMode);

  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDraggingOver) setIsDraggingOver(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDraggingOver(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onDropFile(file);
    }
  };

  const isLoading = loadStatus.phase === 'downloading' || loadStatus.phase === 'parsing';
  const showEmpty = !model && !isLoading && loadStatus.phase !== 'error' && !webglUnavailable;
  const isSplitReference = Boolean(referenceMedia?.visible && referenceMedia.mode === 'split');

  return (
    <div
      className={`relative flex flex-1 overflow-hidden select-none ${
        canvasMode === 'inspect' ? 'bg-[#4A4F57]' : 'bg-[#ebece9] dark:bg-[#242729]'
      }`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Split reference pane sits beside the 3D canvas; mountRef stays in the same wrapper so WebGL never remounts */}
      {isSplitReference && (
        <ReferenceOverlay
          engineRef={engineRef}
          engineReady={engineReady}
          onConfigure={onConfigureReference}
          onClear={onClearReference}
          onScrubAnimation={onScrubAnimation}
          onPlayAnimation={onPlayAnimation}
          onPauseAnimation={onPauseAnimation}
          onStepAnimation={onStepAnimation}
        />
      )}

      <div className="relative min-w-0 flex-1 h-full">
        {/* Dedicated isolated WebGL mount — sibling overlays never trigger canvas remount */}
        <div ref={mountRef} className="h-full w-full touch-none" />

        {/* PiP or Ghost reference overlay (renders null when unloaded or hidden) */}
        {!isSplitReference && (
          <ReferenceOverlay
            engineRef={engineRef}
            engineReady={engineReady}
            onConfigure={onConfigureReference}
            onClear={onClearReference}
            onScrubAnimation={onScrubAnimation}
            onPlayAnimation={onPlayAnimation}
            onPauseAnimation={onPauseAnimation}
            onStepAnimation={onStepAnimation}
          />
        )}

        {/* WebGL unavailable fallback */}
        {webglUnavailable && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#ebece9] p-6 dark:bg-[#242729]">
            <div className="w-full max-w-sm rounded-lg border border-[#d4d7d1] bg-[#f7f8f6] p-5 text-left dark:border-[#3d4347] dark:bg-[#2c3033]">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#1c1f1e] dark:text-[#ecefeb]">
                <AlertCircle className="h-4 w-4 shrink-0 text-[#b5453b] dark:text-[#e07a71]" />
                <span>3D view unavailable</span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-[#5c625f] dark:text-[#989e9b]">
                Enable hardware acceleration or try another browser.
              </p>
            </div>
          </div>
        )}

        {/* Optional compact FPS readout */}
        {showFps && !webglUnavailable && (
          <div
            className="pointer-events-none absolute top-3 left-3 z-10 rounded-md border border-[#d4d7d1] bg-[#f7f8f6]/95 px-2.5 py-1.5 font-mono text-[11px] leading-none text-[#1c1f1e] tabular-nums dark:border-[#3d4347] dark:bg-[#2c3033]/95 dark:text-[#ecefeb]"
            aria-live="off"
          >
            <span>{perf.fps} fps</span>
            <span className="mx-1.5 text-[#8c928e] dark:text-[#6f7673]">/</span>
            <span>{perf.frameMs.toFixed(1)} ms</span>
            <span className="mx-1.5 text-[#8c928e] dark:text-[#6f7673]">/</span>
            <span>{perf.dpr}x</span>
          </div>
        )}

        {/* Floating Reset button — hidden on phone while the bottom sheet is open */}
        {!webglUnavailable && (
          <button
            type="button"
            onClick={onReset}
            aria-label="Reset view"
            title="Reset view"
            className={`absolute right-3 bottom-[calc(64px+var(--safe-bottom))] z-20 min-h-[44px] items-center justify-center gap-1.5 rounded-md border border-[#d4d7d1] bg-[#f7f8f6] px-3.5 text-xs font-medium text-[#1c1f1e] transition-colors duration-150 hover:bg-[#e7e9e5] active:bg-[#dcdfda] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1c6e69] md:right-4 md:bottom-4 dark:border-[#3d4347] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#353a3e] dark:active:bg-[#3d4347] whitespace-nowrap ${
              sheetOpen ? 'hidden md:flex' : 'flex'
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0 text-[#5c625f] dark:text-[#989e9b]" />
            <span>Reset</span>
          </button>
        )}

        {/* Quiet empty state positioned cleanly above the floating Reset button on phones */}
        {showEmpty && (
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-[calc(124px+var(--safe-bottom))] z-10 justify-center px-4 md:bottom-10 ${
              sheetOpen ? 'hidden md:flex' : 'flex'
            }`}
          >
            <div className="pointer-events-auto flex w-full max-w-[300px] flex-col gap-2.5 rounded-lg border border-[#d4d7d1] bg-[#f7f8f6] p-4 dark:border-[#3d4347] dark:bg-[#2c3033]">
              <button
                type="button"
                onClick={onOpenFilePicker}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md bg-[#196661] px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#145450] active:bg-[#104441] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#196661] dark:bg-[#5cc2bc] dark:text-[#0b1313] dark:hover:bg-[#70d1cb] dark:focus-visible:outline-[#5cc2bc] whitespace-nowrap"
              >
                <FolderOpen className="h-4 w-4 shrink-0" />
                <span>Open model</span>
              </button>

              <button
                type="button"
                onClick={onLoadSample}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-[#d4d7d1] bg-transparent px-4 py-2 text-sm font-medium text-[#1c1f1e] transition-colors duration-150 hover:bg-[#e7e9e5] active:bg-[#dcdfda] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1c6e69] dark:border-[#43494d] dark:text-[#ecefeb] dark:hover:bg-[#353a3e] dark:active:bg-[#3d4347] whitespace-nowrap"
              >
                <Download className="h-4 w-4 shrink-0 text-[#5c625f] dark:text-[#989e9b]" />
                <span>{sampleCached ? 'Load sample' : 'Try sample'}</span>
              </button>

              {models.length > 0 && (
                <button
                  type="button"
                  onClick={onOpenLibrary}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-[#d4d7d1] bg-transparent px-4 py-2 text-xs font-medium text-[#464c49] transition-colors duration-150 hover:bg-[#e7e9e5] hover:text-[#1c1f1e] dark:border-[#43494d] dark:text-[#b4bcba] dark:hover:bg-[#353a3e] dark:hover:text-[#ecefeb] whitespace-nowrap"
                >
                  <Layers className="h-3.5 w-3.5 shrink-0" />
                  <span>Models ({models.length})</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Loading state — on phone, shown here only when bottom sheet is collapsed */}
        {isLoading && (
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-[calc(124px+var(--safe-bottom))] z-20 justify-center px-4 md:bottom-10 ${
              sheetOpen ? 'hidden md:flex' : 'flex'
            }`}
          >
            <div
              role="status"
              aria-live="polite"
              className="w-full max-w-[300px] rounded-lg border border-[#d4d7d1] bg-[#f7f8f6] p-4 dark:border-[#3d4347] dark:bg-[#2c3033]"
            >
              <div className="flex items-center justify-between gap-3 text-sm font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
                <span className="truncate">{loadStatus.label || 'Opening model'}</span>
                {typeof loadStatus.progress === 'number' && (
                  <span className="font-mono text-xs text-[#5c625f] tabular-nums dark:text-[#989e9b]">
                    {Math.round(loadStatus.progress * 100)}%
                  </span>
                )}
              </div>
              <progress
                max={100}
                value={
                  typeof loadStatus.progress === 'number'
                    ? Math.max(8, Math.round(loadStatus.progress * 100))
                    : undefined
                }
                className="mt-3 h-1.5 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-[#e4e6e2] dark:[&::-webkit-progress-bar]:bg-[#3a3f43] [&::-webkit-progress-value]:bg-[#1c6e69] dark:[&::-webkit-progress-value]:bg-[#52aaa5] [&::-moz-progress-bar]:bg-[#1c6e69] dark:[&::-moz-progress-bar]:bg-[#52aaa5]"
              />
            </div>
          </div>
        )}

        {/* Error state — on phone, shown here only when bottom sheet is collapsed */}
        {loadStatus.phase === 'error' && (
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-[calc(124px+var(--safe-bottom))] z-20 justify-center px-4 md:bottom-10 ${
              sheetOpen ? 'hidden md:flex' : 'flex'
            }`}
          >
            <div
              role="alert"
              className="pointer-events-auto w-full max-w-[340px] rounded-lg border border-[#cfa19d] bg-[#f7f8f6] p-4 dark:border-[#6e4643] dark:bg-[#2c3033]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#a93b32] dark:text-[#e3827a]" />
                  <div>
                    <p className="text-sm font-semibold text-[#1c1f1e] dark:text-[#ecefeb]">
                      Couldn&apos;t open model
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-[#5c625f] dark:text-[#989e9b]">
                      {loadStatus.error || "This file couldn't be opened as a VRM model."}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onDismissError}
                  aria-label="Dismiss error"
                  title="Dismiss"
                  className="-mt-1.5 -mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-[#5c625f] hover:bg-[#e7e9e5] dark:text-[#989e9b] dark:hover:bg-[#353a3e]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onDismissError();
                    onOpenFilePicker();
                  }}
                  className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-md bg-[#196661] px-3 py-2 text-sm font-semibold text-white hover:bg-[#145450] dark:bg-[#5cc2bc] dark:text-[#0b1313] dark:hover:bg-[#70d1cb] whitespace-nowrap"
                >
                  <FolderOpen className="h-4 w-4 shrink-0" />
                  <span>Open file</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Desktop drag-and-drop overlay */}
      {isDraggingOver && (
        <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-lg border-2 border-dashed border-[#1c6e69] bg-[#f7f8f6]/90 dark:border-[#52aaa5] dark:bg-[#2c3033]/90">
          <p className="text-sm font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
            Drop model, animation, or reference media
          </p>
        </div>
      )}
    </div>
  );
}
