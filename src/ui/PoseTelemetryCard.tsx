import { useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw, AlertTriangle } from 'lucide-react';
import { formatLength, type DisplayUnit, type PoseTelemetry } from '../core';

interface PoseTelemetryCardProps {
  open: boolean;
  telemetry: PoseTelemetry | null;
  error: string | null;
  unit: DisplayUnit;
  includeAllBones: boolean;
  onToggleOpen: () => void;
  onToggleAllBones: (next: boolean) => void;
  onRefresh: () => void;
}

const CLIP_THRESHOLD_M = -0.002;

function fmtCoord(v: number): string {
  return `${v >= 0 ? ' ' : ''}${v.toFixed(3)}`;
}

export function PoseTelemetryCard({
  open,
  telemetry,
  error,
  unit,
  includeAllBones,
  onToggleOpen,
  onToggleAllBones,
  onRefresh,
}: PoseTelemetryCardProps) {
  const [bonesExpanded, setBonesExpanded] = useState(false);

  const clearances: Array<{ key: string; label: string; value: number | null }> = telemetry
    ? [
        {
          key: 'leftFoot',
          label: 'L.Foot',
          value: telemetry.feet.leftSoleClearanceM ?? telemetry.feet.leftFootY,
        },
        {
          key: 'rightFoot',
          label: 'R.Foot',
          value: telemetry.feet.rightSoleClearanceM ?? telemetry.feet.rightFootY,
        },
        {
          key: 'leftHand',
          label: 'L.Hand',
          value: telemetry.hands.left?.palmCenter.y ?? null,
        },
        {
          key: 'rightHand',
          label: 'R.Hand',
          value: telemetry.hands.right?.palmCenter.y ?? null,
        },
      ]
    : [];

  const clippedCount = clearances.filter(
    (c) => c.value !== null && c.value < CLIP_THRESHOLD_M,
  ).length;

  const leftPalmDist = telemetry?.hands.left?.toMouth?.palmDistanceM ?? null;
  const rightPalmDist = telemetry?.hands.right?.toMouth?.palmDistanceM ?? null;

  const boneEntries = telemetry
    ? Object.entries(telemetry.bones).sort(([, a], [, b]) => {
        const am = a.markerId ?? 999;
        const bm = b.markerId ?? 999;
        return am - bm;
      })
    : [];

  return (
    <section
      aria-label="Pose telemetry"
      className="sheet-row rounded-md border border-[#cfd3cd] dark:border-[#43494d]"
    >
      <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5">
        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={open}
          className="flex min-h-[34px] min-w-0 flex-1 items-center gap-1.5 text-left md:min-h-[28px]"
        >
          {open ? (
            <ChevronDown className="sheet-muted h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronRight className="sheet-muted h-3.5 w-3.5 shrink-0" />
          )}
          <span className="truncate text-xs font-semibold text-[#1c1f1e] dark:text-[#ecefeb]">
            Pose telemetry
          </span>
          {clippedCount > 0 && (
            <span
              title={`${clippedCount} extremity below floor`}
              className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[#f8e6e4] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#a93b32] dark:bg-[#412625] dark:text-[#f29188]"
            >
              <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
              {clippedCount}
            </span>
          )}
        </button>

        {open && (
          <div className="flex shrink-0 items-center gap-1">
            {telemetry && (
              <span className="sheet-muted font-mono text-[10px] tabular-nums">
                {telemetry.timeSec.toFixed(2)}s
              </span>
            )}
            <button
              type="button"
              onClick={onRefresh}
              aria-label="Refresh pose telemetry"
              title="Refresh pose telemetry"
              className="flex h-7 w-7 items-center justify-center rounded border border-[#cfd3cd] bg-[#f7f8f6] text-[#464c49] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#b4bcba] dark:hover:bg-[#363c40] dark:hover:text-[#ecefeb]"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      {open && (
        <div className="space-y-2.5 border-t border-[#dcdfda] px-2.5 py-2.5 text-xs dark:border-[#3d4347]">
          {error && (
            <p
              role="alert"
              className="rounded border border-[#c98983] bg-[#f8efee] px-2.5 py-1.5 text-[11px] text-[#7c261f] dark:border-[#6e403c] dark:bg-[#332726] dark:text-[#eab0ab]"
            >
              {error}
            </p>
          )}

          {!telemetry && !error && (
            <p className="sheet-muted py-1 text-[11px]">Reading active pose…</p>
          )}

          {telemetry && (
            <>
              {/* Floor clearance grid */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[#5c625f] dark:text-[#989e9b]">
                  <span>Floor clearance</span>
                  <span className="font-mono normal-case">unit: {unit}</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {clearances.map((item) => {
                    const clipped = item.value !== null && item.value < CLIP_THRESHOLD_M;
                    const near =
                      item.value !== null &&
                      !clipped &&
                      item.value >= CLIP_THRESHOLD_M &&
                      item.value < 0.015;
                    return (
                      <div
                        key={item.key}
                        className={`flex items-center justify-between rounded border px-2 py-1 font-mono text-[11px] tabular-nums ${
                          clipped
                            ? 'border-[#c95248] bg-[#f8e6e4] text-[#9c2b23] dark:border-[#b94b43] dark:bg-[#3d2322] dark:text-[#f59c94]'
                            : near
                              ? 'border-[#c99b44]/60 bg-[#f6f1e4] text-[#7c5611] dark:border-[#8f6f2e] dark:bg-[#332d1f] dark:text-[#e6c278]'
                              : 'border-[#dcdfda] bg-[#f7f8f6] text-[#1c1f1e] dark:border-[#3d4347] dark:bg-[#232629] dark:text-[#ecefeb]'
                        }`}
                      >
                        <span className="font-sans text-[11px] font-medium">{item.label}</span>
                        <span className={clipped ? 'font-semibold' : ''}>
                          {item.value !== null
                            ? formatLength(item.value, unit, { signed: true })
                            : '—'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Palm-to-Mouth distances */}
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-[#5c625f] dark:text-[#989e9b]">
                  Palm to mouth
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <div className="flex items-center justify-between rounded border border-[#dcdfda] bg-[#f7f8f6] px-2 py-1 font-mono text-[11px] tabular-nums text-[#1c1f1e] dark:border-[#3d4347] dark:bg-[#232629] dark:text-[#ecefeb]">
                    <span className="font-sans text-[11px] text-[#464c49] dark:text-[#b4bcba]">
                      L.Palm
                    </span>
                    <span>
                      {leftPalmDist !== null ? formatLength(leftPalmDist, unit) : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded border border-[#dcdfda] bg-[#f7f8f6] px-2 py-1 font-mono text-[11px] tabular-nums text-[#1c1f1e] dark:border-[#3d4347] dark:bg-[#232629] dark:text-[#ecefeb]">
                    <span className="font-sans text-[11px] text-[#464c49] dark:text-[#b4bcba]">
                      R.Palm
                    </span>
                    <span>
                      {rightPalmDist !== null ? formatLength(rightPalmDist, unit) : '—'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Collapsible Bone Marker Coordinates Table */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setBonesExpanded((v) => !v)}
                    aria-expanded={bonesExpanded}
                    className="flex items-center gap-1 text-[11px] font-medium text-[#1c1f1e] hover:text-[#196661] dark:text-[#ecefeb] dark:hover:text-[#6fd1cb]"
                  >
                    {bonesExpanded ? (
                      <ChevronDown className="h-3 w-3 shrink-0" />
                    ) : (
                      <ChevronRight className="h-3 w-3 shrink-0" />
                    )}
                    <span>Bone coordinates ({boneEntries.length})</span>
                  </button>
                  {bonesExpanded && (
                    <button
                      type="button"
                      onClick={() => onToggleAllBones(!includeAllBones)}
                      className="rounded border border-[#cfd3cd] px-1.5 py-0.5 text-[10px] font-medium text-[#464c49] hover:bg-[#e7e9e5] dark:border-[#495055] dark:text-[#b4bcba] dark:hover:bg-[#353a3e]"
                    >
                      {includeAllBones ? 'All bones' : 'Key bones'}
                    </button>
                  )}
                </div>

                {bonesExpanded && (
                  <div className="bench-scroll max-h-[200px] overflow-y-auto rounded border border-[#dcdfda] bg-[#f7f8f6] dark:border-[#3d4347] dark:bg-[#232629]">
                    <table className="w-full border-collapse font-mono text-[10px] tabular-nums">
                      <thead>
                        <tr className="border-b border-[#dcdfda] text-left text-[#5c625f] dark:border-[#3d4347] dark:text-[#989e9b]">
                          <th className="px-1.5 py-1 font-medium">#</th>
                          <th className="px-1.5 py-1 font-medium">Bone</th>
                          <th className="px-1.5 py-1 text-right font-medium">X / Y / Z (m)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#e7e9e5] dark:divide-[#2f3438]">
                        {boneEntries.map(([name, bone]) => {
                          const isClipped = bone.position.y < CLIP_THRESHOLD_M;
                          return (
                            <tr
                              key={name}
                              className={
                                isClipped
                                  ? 'bg-[#f8e6e4]/70 text-[#9c2b23] dark:bg-[#3d2322]/70 dark:text-[#f59c94]'
                                  : 'text-[#1c1f1e] dark:text-[#ecefeb]'
                              }
                            >
                              <td className="px-1.5 py-1 font-semibold text-[#5c625f] dark:text-[#989e9b]">
                                {bone.markerId ?? '·'}
                              </td>
                              <td className="max-w-[96px] truncate px-1.5 py-1 font-sans text-[11px]">
                                {name}
                              </td>
                              <td className="px-1.5 py-1 text-right whitespace-nowrap">
                                {fmtCoord(bone.position.x)}, {fmtCoord(bone.position.y)},{' '}
                                {fmtCoord(bone.position.z)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
