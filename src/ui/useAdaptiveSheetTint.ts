import { type RefObject, useEffect } from 'react';
import type { BackdropMetrics, ThemeMode } from '../core';
import type { VrmBenchEngine } from '../engine';

function srgbToLinear(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.04045 ? clamped / 12.92 : Math.pow((clamped + 0.055) / 1.055, 2.4);
}

function linearToSrgb(l: number): number {
  const clamped = Math.max(0, Math.min(1, l));
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

function contrastRatio(l1: number, l2: number): number {
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Solve for the minimum alpha in [0, 1] of tint color `cTint` over backdrop `cBg` (both sRGB 0..1)
 * that guarantees at least `minRatio` WCAG 2.1 contrast against text luminance `textLuma`.
 */
function solveMinAlphaForContrast(
  cTint: number,
  cBg: number,
  textLuma: number,
  minRatio: number,
): number {
  const baseEffLuma = srgbToLinear(cBg);
  if (contrastRatio(baseEffLuma, textLuma) >= minRatio) {
    return 0;
  }

  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) * 0.5;
    const cEff = mid * cTint + (1 - mid) * cBg;
    const lEff = srgbToLinear(cEff);
    if (contrastRatio(lEff, textLuma) >= minRatio) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return hi;
}

export interface AdaptiveSheetAlphas {
  surfaceAlpha: number;
  rowAlpha: number;
  borderAlpha: number;
}

/**
 * Compute layered translucent opacities from live WebGL backdrop luminance & busyness.
 * - Sheet surface stays most see-through so the avatar behind it remains clearly visible.
 * - Row/text backing meets WCAG AA (>= 4.7:1 for muted labels, >= 7:1 for primary text)
 *   even over pure white or pure black avatars.
 * - Interactive controls stay on solid fills (alpha = 1 in CSS).
 */
export function computeAdaptiveSheetAlphas(
  metrics: BackdropMetrics,
  theme: ThemeMode,
): AdaptiveSheetAlphas {
  const busy = Math.max(0, Math.min(1, metrics.busyness));

  if (theme === 'dark') {
    // Charcoal sheet tint #2c3033 (~0.184 sRGB), muted text #b8bfbc (L = 0.515), primary #ecefeb (L = 0.858)
    const cTint = 0.184;
    const cBgWorst = linearToSrgb(metrics.highLuma);
    const cBgMean = linearToSrgb(metrics.meanLuma);

    // Worst-case 97th-percentile luminance guarantees readability even where a white avatar sits behind center text
    const reqMuted = solveMinAlphaForContrast(cTint, cBgWorst, 0.515, 5.2);
    const reqPrimary = solveMinAlphaForContrast(cTint, cBgWorst, 0.858, 7.5);
    const reqRow = Math.max(reqMuted, reqPrimary);
    const reqSurface = solveMinAlphaForContrast(cTint, cBgMean, 0.858, 5.2);

    // Over dark empty space: very see-through (~0.32 surface, ~0.52 row)
    // Over bright white or busy avatars: row backing strengthens decisively for AA+ while surface stays see-through
    const surfaceAlpha = Math.max(
      0.32,
      Math.min(0.66, Math.max(0.32 + busy * 0.24, reqSurface * 0.7, reqRow * 0.64)),
    );
    const rowAlpha = Math.max(
      surfaceAlpha + 0.18,
      Math.min(0.92, Math.max(0.52 + busy * 0.24, reqRow + busy * 0.05)),
    );
    const borderAlpha = Math.max(0.58, Math.min(0.94, rowAlpha + 0.06));
    return { surfaceAlpha, rowAlpha, borderAlpha };
  }

  // Light theme: sheet tint #f7f8f6 (~0.968 sRGB), muted text #444a47 (L = 0.068), primary #1c1f1e (L = 0.0138)
  const cTint = 0.968;
  const cBgWorst = linearToSrgb(metrics.lowLuma);
  const cBgMean = linearToSrgb(metrics.meanLuma);

  const reqMuted = solveMinAlphaForContrast(cTint, cBgWorst, 0.068, 5.2);
  const reqPrimary = solveMinAlphaForContrast(cTint, cBgWorst, 0.0138, 7.5);
  const reqRow = Math.max(reqMuted, reqPrimary);
  const reqSurface = solveMinAlphaForContrast(cTint, cBgMean, 0.0138, 5.2);

  // Gently lift tint when a very bright white/detailed avatar sits behind a light sheet
  // so rows remain distinct without hiding the avatar
  const whiteAvatarLift = metrics.highLuma > 0.72 && busy > 0.1 ? busy * 0.12 : 0;

  const surfaceAlpha = Math.max(
    0.34,
    Math.min(0.66, Math.max(0.34 + busy * 0.22 + whiteAvatarLift, reqSurface * 0.7, reqRow * 0.64)),
  );
  const rowAlpha = Math.max(
    surfaceAlpha + 0.18,
    Math.min(0.92, Math.max(0.54 + busy * 0.24 + whiteAvatarLift, reqRow + busy * 0.05)),
  );
  const borderAlpha = Math.max(0.60, Math.min(0.94, rowAlpha + 0.06));
  return { surfaceAlpha, rowAlpha, borderAlpha };
}

function applySheetCssVars(
  el: HTMLElement | null,
  surfaceAlpha: number,
  rowAlpha: number,
  borderAlpha: number,
): void {
  if (!el) return;
  el.style.setProperty('--sheet-surface-alpha', surfaceAlpha.toFixed(3));
  el.style.setProperty('--sheet-row-alpha', rowAlpha.toFixed(3));
  el.style.setProperty('--sheet-border-alpha', borderAlpha.toFixed(3));
}

export function useAdaptiveSheetTint(options: {
  sheetRef: RefObject<HTMLDivElement | null>;
  engineRef: RefObject<VrmBenchEngine | null>;
  theme: ThemeMode;
  sheetOpen: boolean;
  engineReady: boolean;
}): void {
  const { sheetRef, engineRef, theme, sheetOpen, engineReady } = options;

  useEffect(() => {
    const engine = engineRef.current;
    const sheetEl = sheetRef.current;
    if (!sheetEl) return;

    const mqDesktop = window.matchMedia('(min-width: 768px)');
    const mqReducedTransparency = window.matchMedia('(prefers-reduced-transparency: reduce)');
    const mqMoreContrast = window.matchMedia('(prefers-contrast: more)');
    const mqForcedColors = window.matchMedia('(forced-colors: active)');

    let smoothedSurface = theme === 'dark' ? 0.36 : 0.38;
    let smoothedRow = theme === 'dark' ? 0.56 : 0.58;
    let smoothedBorder = 0.65;
    let appliedSurface = -1;
    let appliedRow = -1;
    let hasSample = false;

    const shouldForceSolid = () =>
      mqDesktop.matches ||
      mqReducedTransparency.matches ||
      mqMoreContrast.matches ||
      mqForcedColors.matches;

    const syncProbeRegistration = () => {
      if (shouldForceSolid()) {
        applySheetCssVars(sheetRef.current, 1, 1, 1);
        appliedSurface = 1;
        appliedRow = 1;
        engine?.setBackdropProbe(null);
        return;
      }

      // Initialize cleanly before first WebGL readback settles
      if (!hasSample) {
        applySheetCssVars(sheetRef.current, smoothedSurface, smoothedRow, smoothedBorder);
        appliedSurface = smoothedSurface;
        appliedRow = smoothedRow;
      }

      if (!engine) return;
      engine.setBackdropProbe({
        getRect: () => sheetRef.current?.getBoundingClientRect() ?? null,
        onSample: (metrics) => {
          const target = computeAdaptiveSheetAlphas(metrics, theme);
          if (!hasSample) {
            smoothedSurface = target.surfaceAlpha;
            smoothedRow = target.rowAlpha;
            smoothedBorder = target.borderAlpha;
            hasSample = true;
          } else {
            // Smooth temporal EMA prevents flicker/flashing during animation or orbiting
            smoothedSurface = smoothedSurface * 0.68 + target.surfaceAlpha * 0.32;
            smoothedRow = smoothedRow * 0.68 + target.rowAlpha * 0.32;
            smoothedBorder = smoothedBorder * 0.68 + target.borderAlpha * 0.32;
          }

          if (
            Math.abs(smoothedSurface - appliedSurface) >= 0.012 ||
            Math.abs(smoothedRow - appliedRow) >= 0.012
          ) {
            appliedSurface = smoothedSurface;
            appliedRow = smoothedRow;
            applySheetCssVars(sheetRef.current, smoothedSurface, smoothedRow, smoothedBorder);
          }
        },
      });
    };

    syncProbeRegistration();

    const onMediaChange = () => syncProbeRegistration();
    mqDesktop.addEventListener('change', onMediaChange);
    mqReducedTransparency.addEventListener('change', onMediaChange);
    mqMoreContrast.addEventListener('change', onMediaChange);
    mqForcedColors.addEventListener('change', onMediaChange);

    return () => {
      mqDesktop.removeEventListener('change', onMediaChange);
      mqReducedTransparency.removeEventListener('change', onMediaChange);
      mqMoreContrast.removeEventListener('change', onMediaChange);
      mqForcedColors.removeEventListener('change', onMediaChange);
      engine?.setBackdropProbe(null);
    };
  }, [engineRef, sheetRef, theme, engineReady]);

  // Trigger an immediate fresh sample after the sheet finishes expanding or collapsing
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.requestBackdropSample();
    const timer = window.setTimeout(() => {
      engineRef.current?.requestBackdropSample();
    }, 240);
    return () => window.clearTimeout(timer);
  }, [sheetOpen, engineRef]);
}
