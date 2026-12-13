import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  Info,
  Loader2,
  RotateCcw,
  Save,
  X,
} from 'lucide-react';
import {
  isVrmRepairPatchNoop,
  type ModelHealthIssue,
  type ModelHealthReport,
  type VrmRepairPatch,
} from '../core';

interface ModelRepairPanelProps {
  open: boolean;
  modelId: string;
  modelTitle: string;
  health: ModelHealthReport;
  previewActive: boolean;
  onPreviewPatch: (patch: VrmRepairPatch | null) => void;
  onExportFixed: (patch: VrmRepairPatch) => Promise<void>;
  onSaveFixedCopy: (patch: VrmRepairPatch) => Promise<void>;
  onFocusFeet: (view: 'side' | 'front') => void;
  onResetView: () => void;
  onClose: () => void;
}

function metersToMm(m: number): number {
  return Math.round(m * 10000) / 10;
}

function mmToMeters(mm: number): number {
  if (!Number.isFinite(mm)) return 0;
  return mm / 1000;
}

function formatSignedMm(m: number): string {
  const mm = metersToMm(m);
  const abs = Math.abs(mm);
  const str = abs >= 100 ? abs.toFixed(0) : abs.toFixed(1);
  if (Math.abs(mm) < 0.05) return '0.0 mm';
  return `${mm > 0 ? '+' : '-'}${str} mm`;
}

function roundScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.round(scale * 10000) / 10000;
}

export function ModelRepairPanel({
  open,
  modelId,
  modelTitle,
  health,
  previewActive,
  onPreviewPatch,
  onExportFixed,
  onSaveFixedCopy,
  onFocusFeet,
  onResetView,
  onClose,
}: ModelRepairPanelProps) {
  const floorIssue = health.issues.find((i) => i.id === 'floor-contact');
  const originIssue = health.issues.find((i) => i.id === 'origin-offset');
  const scaleIssue = health.issues.find((i) => i.id === 'unit-scale');
  const diagnosticIssues = useMemo(
    () => health.issues.filter((i) => !i.fixable),
    [health.issues],
  );

  const suggested = health.suggestedPatch;

  const [applyFloor, setApplyFloor] = useState(() => Boolean(floorIssue));
  const [floorMm, setFloorMm] = useState(() => metersToMm(suggested.offsetY));

  const [applyOrigin, setApplyOrigin] = useState(() => Boolean(originIssue));
  const [originXMm, setOriginXMm] = useState(() => metersToMm(suggested.offsetX));
  const [originZMm, setOriginZMm] = useState(() => metersToMm(suggested.offsetZ));

  const [applyScale, setApplyScale] = useState(() => Boolean(scaleIssue));
  const [scaleVal, setScaleVal] = useState(() => roundScale(suggested.scale));
  const [showScaleControls, setShowScaleControls] = useState(() => Boolean(scaleIssue));

  // Explicit comparison mode: always starts on Original so opening the panel never alters the viewport silently
  const [viewMode, setViewMode] = useState<'original' | 'preview'>('original');
  const [busyAction, setBusyAction] = useState<'export' | 'save' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Reset staged state whenever the inspected model or its scanned report changes
  useEffect(() => {
    const rec = health.suggestedPatch;
    const fIssue = health.issues.find((i) => i.id === 'floor-contact');
    const oIssue = health.issues.find((i) => i.id === 'origin-offset');
    const sIssue = health.issues.find((i) => i.id === 'unit-scale');

    setApplyFloor(Boolean(fIssue));
    setFloorMm(metersToMm(rec.offsetY));
    setApplyOrigin(Boolean(oIssue));
    setOriginXMm(metersToMm(rec.offsetX));
    setOriginZMm(metersToMm(rec.offsetZ));
    setApplyScale(Boolean(sIssue));
    setScaleVal(roundScale(rec.scale));
    setShowScaleControls(Boolean(sIssue));
    setViewMode('original');
    setErrorMessage(null);
  }, [modelId, health]);

  // Escape closes panel (and parent clears preview)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const effectivePatch = useMemo<VrmRepairPatch>(() => {
    const scale = applyScale && Number.isFinite(scaleVal) && scaleVal > 0 ? scaleVal : 1;
    const offsetY = applyFloor ? mmToMeters(floorMm) : 0;
    const offsetX = applyOrigin ? mmToMeters(originXMm) : 0;
    const offsetZ = applyOrigin ? mmToMeters(originZMm) : 0;
    return { offsetX, offsetY, offsetZ, scale };
  }, [applyFloor, floorMm, applyOrigin, originXMm, originZMm, applyScale, scaleVal]);

  const hasChanges = !isVrmRepairPatchNoop(effectivePatch);

  // Sync preview with engine only while panel is open and user explicitly chose Preview mode
  useEffect(() => {
    if (!open) return;
    if (viewMode === 'preview' && hasChanges) {
      onPreviewPatch(effectivePatch);
    } else {
      onPreviewPatch(null);
    }
  }, [open, viewMode, hasChanges, effectivePatch, onPreviewPatch]);

  if (!open) return null;

  const rawOriginOffsetM = Math.hypot(health.originCenterXM, health.originCenterZM);
  const projectedSoleY = health.soleMinYM * effectivePatch.scale + effectivePatch.offsetY;
  const projectedOriginX = health.originCenterXM * effectivePatch.scale + effectivePatch.offsetX;
  const projectedOriginZ = health.originCenterZM * effectivePatch.scale + effectivePatch.offsetZ;
  const projectedHeightM = health.heightM * effectivePatch.scale;

  // Dynamic fine-slider range centered around suggested floor offset
  const recFloorMm = metersToMm(suggested.offsetY);
  const floorSliderSpan = Math.max(120, Math.ceil((Math.abs(recFloorMm) + 60) / 10) * 10);
  const floorSliderMin = Math.round(recFloorMm - floorSliderSpan);
  const floorSliderMax = Math.round(recFloorMm + floorSliderSpan);

  const handleEnterPreviewOnEdit = () => {
    setErrorMessage(null);
    if (viewMode !== 'preview') {
      setViewMode('preview');
    }
  };

  const handleExport = async () => {
    if (!hasChanges || busyAction) return;
    setBusyAction('export');
    setErrorMessage(null);
    try {
      await onExportFixed(effectivePatch);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to export fixed .vrm.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveCopy = async () => {
    if (!hasChanges || busyAction) return;
    setBusyAction('save');
    setErrorMessage(null);
    try {
      await onSaveFixedCopy(effectivePatch);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save fixed copy.');
    } finally {
      setBusyAction(null);
    }
  };

  const renderSeverityIcon = (severity: ModelHealthIssue['severity']) => {
    if (severity === 'error') {
      return (
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#b5453b] dark:text-[#e3827a]" />
      );
    }
    if (severity === 'warning') {
      return (
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8a5a14] dark:text-[#e0b065]" />
      );
    }
    return <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5c625f] dark:text-[#989e9b]" />;
  };

  return (
    <aside
      role="region"
      aria-label="Model check and fix"
      className="pointer-events-auto flex max-h-[calc(100%-24px)] w-[min(352px,calc(100%-24px))] flex-col overflow-hidden rounded-lg border border-[#d4d7d1] bg-[#f7f8f6] text-left shadow-sm dark:border-[#3d4347] dark:bg-[#2c3033]"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#d4d7d1] px-3.5 py-2.5 dark:border-[#3d4347]">
        <div className="min-w-0">
          <h2 className="text-xs font-semibold text-[#1c1f1e] dark:text-[#ecefeb]">
            Model check &amp; fix
          </h2>
          <p className="truncate text-[11px] text-[#5c625f] dark:text-[#989e9b]">{modelTitle}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close check and fix panel"
          title="Close (Esc)"
          className="-mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] md:h-8 md:w-8 dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#ecefeb]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Explicit Original vs Preview toggle + Camera focus shortcuts */}
      <div className="shrink-0 space-y-2 border-b border-[#e4e6e2] bg-[#f0f1ee] px-3.5 py-2.5 dark:border-[#3a4044] dark:bg-[#25292c]">
        <div
          role="radiogroup"
          aria-label="Viewport comparison"
          className="grid grid-cols-2 gap-1 rounded-md border border-[#d4d7d1] bg-[#e7e9e5] p-0.5 dark:border-[#3d4347] dark:bg-[#1e2124]"
        >
          <button
            type="button"
            role="radio"
            aria-checked={viewMode === 'original'}
            onClick={() => setViewMode('original')}
            className={`min-h-[38px] rounded px-2 text-xs font-medium transition-colors md:min-h-[30px] ${
              viewMode === 'original'
                ? 'bg-[#f7f8f6] text-[#1c1f1e] shadow-xs dark:bg-[#2c3033] dark:text-[#ecefeb]'
                : 'text-[#5c625f] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:text-[#ecefeb]'
            }`}
          >
            Original file
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={viewMode === 'preview'}
            disabled={!hasChanges}
            onClick={() => setViewMode('preview')}
            className={`min-h-[38px] rounded px-2 text-xs font-medium transition-colors disabled:opacity-45 md:min-h-[30px] ${
              viewMode === 'preview'
                ? 'bg-[#196661] text-white dark:bg-[#5cc2bc] dark:text-[#0b1313]'
                : 'text-[#5c625f] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:text-[#ecefeb]'
            }`}
          >
            Preview fix
          </button>
        </div>

        {previewActive && (
          <div className="flex items-center gap-1.5 rounded border border-[#d9c199] bg-[#f9f4ea] px-2.5 py-1.5 text-[11px] font-medium text-[#734a0e] dark:border-[#6b5633] dark:bg-[#332c20] dark:text-[#e6be7a]">
            <Eye className="h-3.5 w-3.5 shrink-0" />
            <span>Previewing unsaved changes — original file untouched</span>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-[#5c625f] dark:text-[#989e9b]">Inspect:</span>
          <button
            type="button"
            onClick={() => onFocusFeet('side')}
            className="min-h-[32px] flex-1 rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:min-h-[26px] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#353a3e]"
          >
            Feet side
          </button>
          <button
            type="button"
            onClick={() => onFocusFeet('front')}
            className="min-h-[32px] flex-1 rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:min-h-[26px] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#353a3e]"
          >
            Feet front
          </button>
          <button
            type="button"
            onClick={onResetView}
            className="min-h-[32px] rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:min-h-[26px] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#353a3e]"
          >
            Full
          </button>
        </div>
      </div>

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
        {/* Fixable in VRM */}
        <section className="space-y-2.5">
          <h3 className="text-[11px] font-semibold tracking-wide text-[#5c625f] uppercase dark:text-[#989e9b]">
            Fixable in .vrm file
          </h3>

          {/* 1. Floor contact (Y) */}
          <div className="rounded-md border border-[#d4d7d1] bg-white p-2.5 dark:border-[#3d4347] dark:bg-[#232629]">
            <div className="flex items-start justify-between gap-2">
              <label className="flex min-h-[32px] cursor-pointer items-center gap-2 text-xs font-medium text-[#1c1f1e] md:min-h-0 dark:text-[#ecefeb]">
                <input
                  type="checkbox"
                  checked={applyFloor}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setApplyFloor(checked);
                    if (checked && Math.abs(floorMm) < 0.05 && Math.abs(recFloorMm) >= 0.05) {
                      setFloorMm(recFloorMm);
                    }
                    if (checked) handleEnterPreviewOnEdit();
                  }}
                  className="h-4 w-4 accent-[#196661] dark:accent-[#5cc2bc]"
                />
                <span>Floor contact (Y)</span>
              </label>
              <span className="font-mono text-[11px] text-[#5c625f] tabular-nums dark:text-[#989e9b]">
                {formatSignedMm(health.soleMinYM)}
                {applyFloor && Math.abs(effectivePatch.offsetY) > 1e-5 && (
                  <span className="text-[#1c6e69] dark:text-[#52aaa5]">
                    {' '}
                    → {formatSignedMm(projectedSoleY)}
                  </span>
                )}
              </span>
            </div>

            {floorIssue && (
              <p className="mt-1 text-[11px] leading-snug text-[#5c625f] dark:text-[#989e9b]">
                {floorIssue.detail}
              </p>
            )}

            <div className="mt-2 flex items-center gap-2">
              <input
                type="range"
                min={floorSliderMin}
                max={floorSliderMax}
                step={0.5}
                value={Math.max(floorSliderMin, Math.min(floorSliderMax, floorMm))}
                aria-label="Floor vertical shift in millimeters"
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setFloorMm(next);
                  setApplyFloor(true);
                  handleEnterPreviewOnEdit();
                }}
                className="h-2 min-w-0 flex-1 accent-[#196661] dark:accent-[#5cc2bc]"
              />
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step={0.5}
                  value={floorMm}
                  aria-label="Floor offset millimeters"
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (Number.isFinite(next)) {
                      setFloorMm(next);
                      setApplyFloor(true);
                      handleEnterPreviewOnEdit();
                    }
                  }}
                  className="h-8 w-[70px] rounded border border-[#cfd3cd] bg-[#f7f8f6] px-1.5 text-right font-mono text-xs text-[#1c1f1e] tabular-nums focus:border-[#1c6e69] focus:outline-none dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:focus:border-[#52aaa5]"
                />
                <span className="text-[11px] text-[#5c625f] dark:text-[#989e9b]">mm</span>
              </div>
              {Math.abs(floorMm - recFloorMm) >= 0.1 && (
                <button
                  type="button"
                  onClick={() => {
                    setFloorMm(recFloorMm);
                    setApplyFloor(Math.abs(recFloorMm) >= 0.1);
                    if (Math.abs(recFloorMm) >= 0.1) handleEnterPreviewOnEdit();
                  }}
                  title="Reset to measured sole offset"
                  aria-label="Reset floor offset to measured value"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-[#cfd3cd] text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] dark:border-[#495055] dark:text-[#989e9b] dark:hover:bg-[#353a3e]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* 2. Origin centering (X / Z) */}
          <div className="rounded-md border border-[#d4d7d1] bg-white p-2.5 dark:border-[#3d4347] dark:bg-[#232629]">
            <div className="flex items-start justify-between gap-2">
              <label className="flex min-h-[32px] cursor-pointer items-center gap-2 text-xs font-medium text-[#1c1f1e] md:min-h-0 dark:text-[#ecefeb]">
                <input
                  type="checkbox"
                  checked={applyOrigin}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setApplyOrigin(checked);
                    if (checked) handleEnterPreviewOnEdit();
                  }}
                  className="h-4 w-4 accent-[#196661] dark:accent-[#5cc2bc]"
                />
                <span>Origin center (X / Z)</span>
              </label>
              <span className="font-mono text-[11px] text-[#5c625f] tabular-nums dark:text-[#989e9b]">
                {Math.round(rawOriginOffsetM * 1000)} mm
                {applyOrigin &&
                  (Math.abs(effectivePatch.offsetX) > 1e-5 ||
                    Math.abs(effectivePatch.offsetZ) > 1e-5) && (
                    <span className="text-[#1c6e69] dark:text-[#52aaa5]">
                      {' '}
                      → {Math.round(Math.hypot(projectedOriginX, projectedOriginZ) * 1000)} mm
                    </span>
                  )}
              </span>
            </div>

            {originIssue && (
              <p className="mt-1 text-[11px] leading-snug text-[#5c625f] dark:text-[#989e9b]">
                {originIssue.detail}
              </p>
            )}

            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="flex items-center gap-1.5 text-[11px] text-[#5c625f] dark:text-[#989e9b]">
                <span className="w-3 font-mono font-semibold">X</span>
                <input
                  type="number"
                  step={1}
                  value={originXMm}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (Number.isFinite(next)) {
                      setOriginXMm(next);
                      setApplyOrigin(true);
                      handleEnterPreviewOnEdit();
                    }
                  }}
                  className="h-8 min-w-0 flex-1 rounded border border-[#cfd3cd] bg-[#f7f8f6] px-1.5 text-right font-mono text-xs text-[#1c1f1e] tabular-nums focus:border-[#1c6e69] focus:outline-none dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:focus:border-[#52aaa5]"
                />
                <span>mm</span>
              </label>
              <label className="flex items-center gap-1.5 text-[11px] text-[#5c625f] dark:text-[#989e9b]">
                <span className="w-3 font-mono font-semibold">Z</span>
                <input
                  type="number"
                  step={1}
                  value={originZMm}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (Number.isFinite(next)) {
                      setOriginZMm(next);
                      setApplyOrigin(true);
                      handleEnterPreviewOnEdit();
                    }
                  }}
                  className="h-8 min-w-0 flex-1 rounded border border-[#cfd3cd] bg-[#f7f8f6] px-1.5 text-right font-mono text-xs text-[#1c1f1e] tabular-nums focus:border-[#1c6e69] focus:outline-none dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:focus:border-[#52aaa5]"
                />
                <span>mm</span>
              </label>
            </div>
          </div>

          {/* 3. Scale (expanded automatically if unit-scale is flagged, collapsible otherwise) */}
          <div className="rounded-md border border-[#d4d7d1] bg-white p-2.5 dark:border-[#3d4347] dark:bg-[#232629]">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowScaleControls((v) => !v)}
                className="flex items-center gap-1.5 text-xs font-medium text-[#1c1f1e] dark:text-[#ecefeb]"
              >
                {showScaleControls ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                )}
                <span>Uniform scale</span>
              </button>
              <span className="font-mono text-[11px] text-[#5c625f] tabular-nums dark:text-[#989e9b]">
                {health.heightM.toFixed(2)} m
                {applyScale && Math.abs(effectivePatch.scale - 1) > 1e-4 && (
                  <span className="text-[#1c6e69] dark:text-[#52aaa5]">
                    {' '}
                    → {projectedHeightM.toFixed(2)} m
                  </span>
                )}
              </span>
            </div>

            {showScaleControls && (
              <div className="mt-2 space-y-2 border-t border-[#e4e6e2] pt-2 dark:border-[#34393d]">
                {scaleIssue && (
                  <p className="text-[11px] leading-snug text-[#5c625f] dark:text-[#989e9b]">
                    {scaleIssue.detail}
                  </p>
                )}
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={applyScale}
                    aria-label="Enable uniform scale repair"
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setApplyScale(checked);
                      if (checked) handleEnterPreviewOnEdit();
                    }}
                    className="h-4 w-4 accent-[#196661] dark:accent-[#5cc2bc]"
                  />
                  <input
                    type="number"
                    step={0.01}
                    min={0.005}
                    max={200}
                    value={scaleVal}
                    aria-label="Scale multiplier"
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      if (Number.isFinite(next) && next > 0) {
                        setScaleVal(next);
                        setApplyScale(Math.abs(next - 1) > 1e-4);
                        if (Math.abs(next - 1) > 1e-4) handleEnterPreviewOnEdit();
                      }
                    }}
                    className="h-8 min-w-0 flex-1 rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-right font-mono text-xs text-[#1c1f1e] tabular-nums focus:border-[#1c6e69] focus:outline-none dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:focus:border-[#52aaa5]"
                  />
                  <span className="text-[11px] text-[#5c625f] dark:text-[#989e9b]">×</span>
                  {scaleIssue && (
                    <button
                      type="button"
                      onClick={() => {
                        const s = roundScale(suggested.scale);
                        setScaleVal(s);
                        setApplyScale(true);
                        handleEnterPreviewOnEdit();
                      }}
                      className="h-8 rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 font-mono text-[11px] text-[#1c1f1e] hover:bg-[#e7e9e5] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#353a3e]"
                    >
                      {roundScale(suggested.scale)}×
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Report-only diagnostics */}
        <section className="space-y-1.5">
          <h3 className="text-[11px] font-semibold tracking-wide text-[#5c625f] uppercase dark:text-[#989e9b]">
            Diagnostics (report only)
          </h3>
          {diagnosticIssues.length > 0 ? (
            <div className="divide-y divide-[#e4e6e2] rounded-md border border-[#d4d7d1] bg-white dark:divide-[#34393d] dark:border-[#3d4347] dark:bg-[#232629]">
              {diagnosticIssues.map((issue) => (
                <div key={issue.id} className="flex items-start gap-2 px-2.5 py-2">
                  {renderSeverityIcon(issue.severity)}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
                      {issue.title}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-snug text-[#5c625f] dark:text-[#989e9b]">
                      {issue.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-md border border-[#d4d7d1] bg-white px-2.5 py-2 text-xs text-[#464c49] dark:border-[#3d4347] dark:bg-[#232629] dark:text-[#c7cecb]">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#1c6e69] dark:text-[#52aaa5]" />
              <span>Humanoid rig and VRM metadata passed.</span>
            </div>
          )}
        </section>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-md border border-[#cfa19d] bg-[#f8efee] px-2.5 py-2 text-[11px] text-[#7c261f] dark:border-[#6e4643] dark:bg-[#332726] dark:text-[#eab0ab]"
          >
            {errorMessage}
          </div>
        )}
      </div>

      {/* Commit footer */}
      <div className="shrink-0 space-y-1.5 border-t border-[#d4d7d1] bg-[#f0f1ee] px-3.5 py-2.5 dark:border-[#3d4347] dark:bg-[#25292c]">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!hasChanges || busyAction !== null}
            onClick={() => void handleExport()}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-2.5 text-xs font-medium text-[#1c1f1e] transition-colors hover:bg-[#e7e9e5] disabled:opacity-45 md:min-h-[36px] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#353a3e]"
          >
            {busyAction === 'export' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
            ) : (
              <Download className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>Export .vrm</span>
          </button>
          <button
            type="button"
            disabled={!hasChanges || busyAction !== null}
            onClick={() => void handleSaveCopy()}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-md bg-[#196661] px-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#145450] disabled:opacity-45 md:min-h-[36px] dark:bg-[#5cc2bc] dark:text-[#0b1313] dark:hover:bg-[#70d1cb]"
          >
            {busyAction === 'save' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
            ) : (
              <Save className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>Save fixed copy</span>
          </button>
        </div>
        <p className="text-[10px] leading-snug text-[#5c625f] dark:text-[#989e9b]">
          Patches real .vrm mesh vertices, skeleton, and bind matrices. Original file stays intact.
        </p>
      </div>
    </aside>
  );
}
