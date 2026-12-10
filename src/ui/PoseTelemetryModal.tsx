import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw, X } from 'lucide-react';
import type { HandPoseTelemetry, PoseTelemetry, Vec3 } from '../core';

interface PoseTelemetryModalProps {
  open: boolean;
  telemetry: PoseTelemetry | null;
  error: string | null;
  includeAllBones: boolean;
  onToggleAllBones: (next: boolean) => void;
  onRefresh: () => void;
  onClose: () => void;
}

function fmtCm(meters: number): string {
  const cm = meters * 100;
  return `${cm >= 0 ? '+' : ''}${cm.toFixed(1)}cm`;
}

function fmtDistCm(meters: number): string {
  return `${(meters * 100).toFixed(1)}cm`;
}

function fmtMm(meters: number | null): string {
  if (meters === null) return '—';
  const mm = Math.round(meters * 1000);
  return `${mm >= 0 ? '+' : ''}${mm}mm`;
}

function fmtVec3(v: Vec3): string {
  return `${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}`;
}

function clearanceClass(meters: number | null): string {
  if (meters === null) return 'text-[#5c625f] dark:text-[#989e9b]';
  if (meters < -0.008) return 'text-[#a93b32] dark:text-[#e3827a]';
  if (meters <= 0.02) return 'text-[#1c6e69] dark:text-[#52aaa5]';
  return 'text-[#1c1f1e] dark:text-[#ecefeb]';
}

function HandSummaryCard({
  label,
  hand,
}: {
  label: string;
  hand: HandPoseTelemetry | null;
}) {
  if (!hand) {
    return (
      <div className="rounded-md border border-[#dcdfda] bg-[#f7f8f6] p-2.5 dark:border-[#3d4347] dark:bg-[#272b2e]">
        <div className="text-[11px] font-medium text-[#5c625f] dark:text-[#989e9b]">{label}</div>
        <div className="mt-1 font-mono text-[11px] text-[#5c625f] dark:text-[#989e9b]">N/A</div>
      </div>
    );
  }

  const mouth = hand.toMouth;
  const facingDot = mouth?.palmFacingCameraDot ?? 0;
  const facingLabel =
    facingDot > 0.35
      ? 'camera'
      : facingDot < -0.35
        ? 'avatar'
        : 'edge';

  return (
    <div className="space-y-1.5 rounded-md border border-[#dcdfda] bg-[#f7f8f6] p-2.5 dark:border-[#3d4347] dark:bg-[#272b2e]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium">{label}</span>
        <span className="font-mono text-[10px] text-[#5c625f] dark:text-[#989e9b]">
          palm → {facingLabel}
        </span>
      </div>

      {mouth ? (
        <div className="space-y-0.5 font-mono text-[11px] tabular-nums">
          <div className="flex items-center justify-between">
            <span className="text-[#5c625f] dark:text-[#989e9b]">Palm → mouth</span>
            <span
              className={
                mouth.palmDistanceM <= 0.16
                  ? 'text-[#1c6e69] dark:text-[#52aaa5]'
                  : 'text-[#1c1f1e] dark:text-[#ecefeb]'
              }
            >
              {fmtDistCm(mouth.palmDistanceM)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#5c625f] dark:text-[#989e9b]">Tips → mouth</span>
            <span>{fmtDistCm(mouth.fingertipsDistanceM)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#5c625f] dark:text-[#989e9b]">Palm angle</span>
            <span
              className={
                mouth.palmFacingMouthAngleDeg <= 55
                  ? 'text-[#1c6e69] dark:text-[#52aaa5]'
                  : 'text-[#1c1f1e] dark:text-[#ecefeb]'
              }
            >
              {mouth.palmFacingMouthAngleDeg.toFixed(0)}°
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#5c625f] dark:text-[#989e9b]">
            <span>Offset (R/U/F)</span>
            <span>
              {fmtCm(mouth.fingertipsOffsetInFaceFrame.right)}{' '}
              {fmtCm(mouth.fingertipsOffsetInFaceFrame.up)}{' '}
              {fmtCm(mouth.fingertipsOffsetInFaceFrame.forward)}
            </span>
          </div>
        </div>
      ) : (
        <div className="font-mono text-[11px] text-[#5c625f] dark:text-[#989e9b]">
          Wrist {fmtVec3(hand.wrist)}
        </div>
      )}

      {hand.toBody && (
        <div className="flex items-center justify-between border-t border-[#e4e6e2] pt-1.5 font-mono text-[10px] tabular-nums text-[#5c625f] dark:border-[#383e42] dark:text-[#989e9b]">
          <span>Body clearance</span>
          <span className="flex items-center gap-2">
            {hand.toBody.torsoClearanceM !== null && (
              <span
                className={
                  hand.toBody.torsoClearanceM < 0.08
                    ? 'text-[#a93b32] dark:text-[#e3827a]'
                    : undefined
                }
              >
                torso {fmtDistCm(hand.toBody.torsoClearanceM)}
              </span>
            )}
            {hand.toBody.hipClearanceM !== null && (
              <span
                className={
                  hand.toBody.hipClearanceM < 0.08
                    ? 'text-[#a93b32] dark:text-[#e3827a]'
                    : undefined
                }
              >
                hip {fmtDistCm(hand.toBody.hipClearanceM)}
              </span>
            )}
          </span>
        </div>
      )}
    </div>
  );
}

export function PoseTelemetryModal({
  open,
  telemetry,
  error,
  includeAllBones,
  onToggleAllBones,
  onRefresh,
  onClose,
}: PoseTelemetryModalProps) {
  const [bonesOpen, setBonesOpen] = useState(false);
  const [boneSearch, setBoneSearch] = useState('');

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

  const boneEntries = useMemo(() => {
    if (!telemetry) return [];
    const query = boneSearch.trim().toLowerCase();
    return Object.entries(telemetry.bones).filter(([name]) =>
      query.length === 0 ? true : name.toLowerCase().includes(query),
    );
  }, [telemetry, boneSearch]);

  const activeExprEntries = useMemo(() => {
    if (!telemetry) return [];
    return Object.entries(telemetry.activeExpressions).sort((a, b) => b[1] - a[1]);
  }, [telemetry]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label="Pose telemetry"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/25 p-3 md:pointer-events-none md:items-start md:justify-start md:bg-transparent md:p-4 md:pt-[70px]"
    >
      <div className="pointer-events-auto flex max-h-[80dvh] w-full max-w-[420px] flex-col rounded-lg border border-[#cfd3cd] bg-[#f7f8f6] text-[#1c1f1e] shadow-sm md:max-h-[calc(100dvh-100px)] md:w-[340px] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb]">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[#dcdfda] px-4 py-3 dark:border-[#3d4347]">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">Pose telemetry</h2>
            {telemetry && (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[11px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                <span className="truncate">
                  {telemetry.activeClipName ?? 'Rest pose'}
                </span>
                {telemetry.duration > 0 && (
                  <span>
                    {telemetry.timeSec.toFixed(2)}s / {telemetry.duration.toFixed(2)}s
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onRefresh}
              aria-label="Refresh pose telemetry"
              title="Refresh"
              className="flex h-11 w-11 items-center justify-center rounded-md text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] md:h-8 md:w-8 dark:text-[#989e9b] dark:hover:bg-[#363c40] dark:hover:text-[#ecefeb]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              title="Close (Esc)"
              className="-mr-1 flex h-11 w-11 items-center justify-center rounded-md text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] md:h-8 md:w-8 dark:text-[#989e9b] dark:hover:bg-[#363c40] dark:hover:text-[#ecefeb]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="bench-scroll flex-1 space-y-3 overflow-y-auto p-4">
          {error && (
            <div className="rounded-md border border-[#d8a7a7] bg-[#f7ecec] px-3 py-2 text-xs text-[#8a2e2e] dark:border-[#6e3e3e] dark:bg-[#3b2626] dark:text-[#f2b3b3]">
              {error}
            </div>
          )}

          {telemetry && (
            <>
              {/* Hands to mouth */}
              <div className="space-y-2">
                <HandSummaryCard label="Left hand" hand={telemetry.hands.left} />
                <HandSummaryCard label="Right hand" hand={telemetry.hands.right} />
              </div>

              {/* Feet clearance & Face */}
              <div className="divide-y divide-[#e4e6e2] rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:divide-[#383e42] dark:border-[#3d4347] dark:bg-[#272b2e]">
                <div className="flex items-center justify-between px-3 py-2 text-xs">
                  <span className="text-[#5c625f] dark:text-[#989e9b]">Floor clearance</span>
                  <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                    <span>
                      L{' '}
                      <span className={clearanceClass(telemetry.feet.leftSoleClearanceM)}>
                        {fmtMm(telemetry.feet.leftSoleClearanceM)}
                      </span>
                    </span>
                    <span>
                      R{' '}
                      <span className={clearanceClass(telemetry.feet.rightSoleClearanceM)}>
                        {fmtMm(telemetry.feet.rightSoleClearanceM)}
                      </span>
                    </span>
                  </div>
                </div>

                {telemetry.face && (
                  <div className="space-y-1 px-3 py-2 font-mono text-[11px] tabular-nums">
                    <div className="flex items-center justify-between">
                      <span className="font-sans text-xs text-[#5c625f] dark:text-[#989e9b]">
                        Mouth
                      </span>
                      <span>{fmtVec3(telemetry.face.mouth)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-sans text-xs text-[#5c625f] dark:text-[#989e9b]">
                        Eyes
                      </span>
                      <span>{fmtVec3(telemetry.face.eyesCenter)}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Active facial expressions (shown only when > 0 active) */}
              {activeExprEntries.length > 0 && (
                <div className="rounded-md border border-[#dcdfda] bg-[#f7f8f6] px-3 py-2 dark:border-[#3d4347] dark:bg-[#272b2e]">
                  <div className="text-[11px] font-medium text-[#5c625f] dark:text-[#989e9b]">
                    Active expressions
                  </div>
                  <div className="mt-1.5 space-y-1 font-mono text-[11px] tabular-nums">
                    {activeExprEntries.map(([name, value]) => (
                      <div key={name} className="flex items-center justify-between">
                        <span className="truncate">{name}</span>
                        <span className="text-[#1c6e69] dark:text-[#52aaa5]">
                          {value.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Collapsible bone coordinates */}
              <div className="rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:border-[#3d4347] dark:bg-[#272b2e]">
                <button
                  type="button"
                  onClick={() => setBonesOpen((v) => !v)}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium md:min-h-[38px]"
                >
                  <div className="flex items-center gap-1.5">
                    {bonesOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                    )}
                    <span>World bones</span>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                    {Object.keys(telemetry.bones).length}
                  </span>
                </button>

                {bonesOpen && (
                  <div className="space-y-2 border-t border-[#e4e6e2] p-3 dark:border-[#383e42]">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={boneSearch}
                        onChange={(e) => setBoneSearch(e.target.value)}
                        placeholder="Filter bones"
                        aria-label="Filter bones"
                        className="h-9 min-w-0 flex-1 rounded border border-[#d4d7d1] bg-white px-2 text-xs text-[#1c1f1e] focus:border-[#1c6e69] focus:outline-none md:h-7 dark:border-[#43494d] dark:bg-[#222629] dark:text-[#ecefeb] dark:focus:border-[#52aaa5]"
                      />
                      <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] text-[#5c625f] dark:text-[#989e9b]">
                        <input
                          type="checkbox"
                          checked={includeAllBones}
                          onChange={(e) => onToggleAllBones(e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#1c6e69] dark:accent-[#52aaa5]"
                        />
                        <span>All</span>
                      </label>
                    </div>

                    <div className="bench-scroll max-h-48 divide-y divide-[#e4e6e2] overflow-y-auto rounded border border-[#dcdfda] font-mono text-[11px] tabular-nums dark:divide-[#383e42] dark:border-[#3d4347]">
                      {boneEntries.map(([name, data]) => (
                        <div
                          key={name}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                        >
                          <span className="min-w-0 truncate">{name}</span>
                          <span className="shrink-0 text-[#5c625f] dark:text-[#989e9b]">
                            {fmtVec3(data.position)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
