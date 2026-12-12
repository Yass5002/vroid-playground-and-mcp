import { useEffect, useMemo, useState } from 'react';
import { Check, FlipHorizontal2, RotateCcw, Stamp, X } from 'lucide-react';
import {
  type ActiveHandPresetId,
  type PoseKeyframeMask,
  type PoseSculptPresetId,
  type PoseSculptState,
  type VrmHumanBoneName,
} from '../core';

interface PoseSculptModalProps {
  open: boolean;
  sculpt: PoseSculptState;
  error: string | null;
  hasActiveClip: boolean;
  onSetBones: (opts: {
    bones?: Partial<Record<VrmHumanBoneName, [number, number, number]>>;
    handPreset?: { hand: 'left' | 'right' | 'both'; preset: ActiveHandPresetId; strength?: number };
    sculptPreset?: PoseSculptPresetId;
    mask?: PoseKeyframeMask;
  }) => void;
  onMirror: (direction: 'leftToRight' | 'rightToLeft') => void;
  onReset: (bones?: VrmHumanBoneName[]) => void;
  onStamp: (opts: {
    startSec: number;
    endSec: number;
    fadeInSec: number;
    fadeOutSec: number;
    mask: PoseKeyframeMask;
    label?: string;
    exitAfterStamp?: boolean;
  }) => void;
  onClose: () => void;
}

type BoneGroupId = 'arms' | 'leftHand' | 'rightHand' | 'torso' | 'legs';

const BONE_GROUPS: ReadonlyArray<{
  id: BoneGroupId;
  label: string;
  bones: readonly VrmHumanBoneName[];
}> = [
  {
    id: 'arms',
    label: 'Arms',
    bones: [
      'leftShoulder',
      'leftUpperArm',
      'leftLowerArm',
      'leftHand',
      'rightShoulder',
      'rightUpperArm',
      'rightLowerArm',
      'rightHand',
    ],
  },
  {
    id: 'leftHand',
    label: 'L hand',
    bones: [
      'leftHand',
      'leftThumbMetacarpal',
      'leftThumbProximal',
      'leftThumbDistal',
      'leftIndexProximal',
      'leftIndexIntermediate',
      'leftIndexDistal',
      'leftMiddleProximal',
      'leftMiddleIntermediate',
      'leftMiddleDistal',
      'leftRingProximal',
      'leftRingIntermediate',
      'leftRingDistal',
      'leftLittleProximal',
      'leftLittleIntermediate',
      'leftLittleDistal',
    ],
  },
  {
    id: 'rightHand',
    label: 'R hand',
    bones: [
      'rightHand',
      'rightThumbMetacarpal',
      'rightThumbProximal',
      'rightThumbDistal',
      'rightIndexProximal',
      'rightIndexIntermediate',
      'rightIndexDistal',
      'rightMiddleProximal',
      'rightMiddleIntermediate',
      'rightMiddleDistal',
      'rightRingProximal',
      'rightRingIntermediate',
      'rightRingDistal',
      'rightLittleProximal',
      'rightLittleIntermediate',
      'rightLittleDistal',
    ],
  },
  {
    id: 'torso',
    label: 'Torso',
    bones: ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head'],
  },
  {
    id: 'legs',
    label: 'Legs',
    bones: [
      'leftUpperLeg',
      'leftLowerLeg',
      'leftFoot',
      'leftToes',
      'rightUpperLeg',
      'rightLowerLeg',
      'rightFoot',
      'rightToes',
    ],
  },
];

const MASK_OPTIONS: ReadonlyArray<{ id: PoseKeyframeMask; label: string }> = [
  { id: 'armsAndHands', label: 'Arms & hands' },
  { id: 'handsOnly', label: 'Hands only' },
  { id: 'upperBody', label: 'Upper body' },
  { id: 'leftArm', label: 'Left arm' },
  { id: 'rightArm', label: 'Right arm' },
  { id: 'head', label: 'Head' },
  { id: 'legs', label: 'Legs' },
  { id: 'fullBody', label: 'Full body' },
  { id: 'custom', label: 'Modified only' },
];

const QUICK_STARTERS: ReadonlyArray<{ id: PoseSculptPresetId; label: string }> = [
  { id: 'heartHands', label: 'Heart' },
  { id: 'prayerHands', label: 'Prayer' },
  { id: 'talkingOpen', label: 'Talking' },
  { id: 'waveRight', label: 'Wave' },
];

const HAND_PRESET_OPTIONS: ReadonlyArray<{ id: ActiveHandPresetId; label: string }> = [
  { id: 'heart', label: 'Heart' },
  { id: 'open', label: 'Open' },
  { id: 'relaxed', label: 'Relaxed' },
  { id: 'fist', label: 'Fist' },
  { id: 'point', label: 'Point' },
  { id: 'peace', label: 'Peace' },
  { id: 'pinch', label: 'Pinch' },
];

function fmtDeg(v: number): string {
  const r = Math.round(v * 10) / 10;
  return r > 0 ? `+${r.toFixed(0)}°` : `${r.toFixed(0)}°`;
}

export function PoseSculptModal({
  open,
  sculpt,
  error,
  hasActiveClip,
  onSetBones,
  onMirror,
  onReset,
  onStamp,
  onClose,
}: PoseSculptModalProps) {
  const [group, setGroup] = useState<BoneGroupId>('arms');
  const [mask, setMask] = useState<PoseKeyframeMask>(sculpt.mask || 'armsAndHands');
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(0.7);
  const [fadeSec, setFadeSec] = useState(0.18);
  const [label, setLabel] = useState('');
  const [stampedNotice, setStampedNotice] = useState(false);

  // Sync default stamp window whenever frozen timestamp changes
  useEffect(() => {
    if (!open || !sculpt.active) return;
    const dur = Math.max(sculpt.duration, 0.1);
    const s = Math.max(0, Number((sculpt.timeSec - 0.35).toFixed(2)));
    const e = Math.min(dur, Math.max(s + 0.2, Number((sculpt.timeSec + 0.35).toFixed(2))));
    setStartSec(s);
    setEndSec(e);
    setMask(sculpt.mask || 'armsAndHands');
    setLabel(`Pose @ ${sculpt.timeSec.toFixed(2)}s`);
    setStampedNotice(false);
  }, [open, sculpt.active, sculpt.timeSec, sculpt.duration, sculpt.clipId, sculpt.mask]);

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

  const modifiedSet = useMemo(() => new Set(sculpt.modifiedBones), [sculpt.modifiedBones]);
  const presentSet = useMemo(() => new Set(sculpt.presentBones), [sculpt.presentBones]);

  const visibleBones = useMemo(() => {
    const def = BONE_GROUPS.find((g) => g.id === group) ?? BONE_GROUPS[0];
    return def.bones.filter((b) => presentSet.has(b));
  }, [group, presentSet]);

  if (!open) return null;

  const clipDuration = Math.max(sculpt.duration, 0.1);

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label="Freeze and sculpt pose"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/25 p-3 md:pointer-events-none md:items-start md:justify-start md:bg-transparent md:p-4 md:pt-[70px]"
    >
      <div className="pointer-events-auto flex max-h-[82dvh] w-full max-w-[420px] flex-col rounded-lg border border-[#cfd3cd] bg-[#f7f8f6] text-[#1c1f1e] shadow-sm md:max-h-[calc(100dvh-100px)] md:w-[356px] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb]">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[#dcdfda] px-4 py-3 dark:border-[#3d4347]">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">Pose sculpt</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[11px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
              <span className="truncate">{sculpt.clipName ?? 'Frozen pose'}</span>
              {sculpt.duration > 0 && <span>@ {sculpt.timeSec.toFixed(2)}s</span>}
              {sculpt.modifiedBones.length > 0 && (
                <span className="text-[#1c6e69] dark:text-[#52aaa5]">
                  {sculpt.modifiedBones.length} edited
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => onReset()}
              disabled={sculpt.modifiedBones.length === 0}
              aria-label="Reset sculpted pose"
              title="Reset to frozen frame"
              className="flex h-11 w-11 items-center justify-center rounded-md text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] disabled:opacity-35 md:h-8 md:w-8 dark:text-[#989e9b] dark:hover:bg-[#363c40] dark:hover:text-[#ecefeb]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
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

        {/* Scrollable Sculpt Body */}
        <div className="bench-scroll flex-1 space-y-3 overflow-y-auto p-3.5">
          {error && (
            <div className="rounded-md border border-[#d8a7a7] bg-[#f7ecec] px-3 py-2 text-xs text-[#8a2e2e] dark:border-[#6e3e3e] dark:bg-[#3b2626] dark:text-[#f2b3b3]">
              {error}
            </div>
          )}

          {/* Quick pose starters + Mirror */}
          <div className="space-y-2 rounded-md border border-[#dcdfda] bg-[#f1f3ef] p-2.5 dark:border-[#3d4347] dark:bg-[#23272a]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#5c625f] dark:text-[#989e9b]">
                Quick pose
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onMirror('leftToRight')}
                  title="Mirror left bones to right"
                  className="flex h-7 items-center gap-1 rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
                >
                  <FlipHorizontal2 className="h-3 w-3" />
                  <span>L→R</span>
                </button>
                <button
                  type="button"
                  onClick={() => onMirror('rightToLeft')}
                  title="Mirror right bones to left"
                  className="flex h-7 items-center gap-1 rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
                >
                  <FlipHorizontal2 className="h-3 w-3" />
                  <span>R→L</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {QUICK_STARTERS.map((starter) => (
                <button
                  key={starter.id}
                  type="button"
                  onClick={() => onSetBones({ sculptPreset: starter.id })}
                  className="min-h-[34px] rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] font-medium text-[#1c1f1e] hover:border-[#1c6e69] hover:text-[#1c6e69] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:border-[#52aaa5] dark:hover:text-[#52aaa5]"
                >
                  {starter.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 pt-0.5">
              <span className="shrink-0 text-[11px] text-[#5c625f] dark:text-[#989e9b]">
                Fingers
              </span>
              <select
                aria-label="Apply finger preset"
                defaultValue=""
                onChange={(e) => {
                  const val = e.target.value as ActiveHandPresetId | '';
                  if (!val) return;
                  onSetBones({ handPreset: { hand: 'both', preset: val, strength: 1 } });
                  e.target.value = '';
                }}
                className="h-8 min-w-0 flex-1 rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-xs text-[#1c1f1e] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb]"
              >
                <option value="">Apply to both hands…</option>
                {HAND_PRESET_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Bone Group Selector */}
          <div className="grid grid-cols-5 gap-1 rounded-md border border-[#dcdfda] bg-[#ebece9] p-1 dark:border-[#3d4347] dark:bg-[#222528]">
            {BONE_GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGroup(g.id)}
                className={`min-h-[32px] rounded px-1 text-[11px] font-medium transition-colors ${
                  group === g.id
                    ? 'bg-[#f7f8f6] text-[#1c6e69] shadow-xs dark:bg-[#2c3033] dark:text-[#52aaa5]'
                    : 'text-[#5c625f] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:text-[#ecefeb]'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>

          {/* Live Bone Rotation Sliders */}
          <div className="space-y-2">
            {visibleBones.length === 0 ? (
              <div className="rounded-md border border-[#dcdfda] bg-[#f1f3ef] p-3 text-center text-xs text-[#5c625f] dark:border-[#3d4347] dark:bg-[#23272a] dark:text-[#989e9b]">
                No bones in this group on the active model.
              </div>
            ) : (
              visibleBones.map((bone) => {
                const rot = sculpt.bones[bone] ?? [0, 0, 0];
                const isEdited = modifiedSet.has(bone);
                return (
                  <div
                    key={bone}
                    className="space-y-1.5 rounded-md border border-[#dcdfda] bg-[#f1f3ef] px-2.5 py-2 dark:border-[#3d4347] dark:bg-[#23272a]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`truncate font-mono text-[11px] font-medium ${
                          isEdited
                            ? 'text-[#1c6e69] dark:text-[#52aaa5]'
                            : 'text-[#1c1f1e] dark:text-[#ecefeb]'
                        }`}
                      >
                        {bone}
                      </span>
                      <button
                        type="button"
                        onClick={() => onReset([bone])}
                        disabled={!isEdited}
                        aria-label={`Reset ${bone}`}
                        title={`Reset ${bone}`}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] disabled:pointer-events-none disabled:opacity-0 dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#ecefeb]"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                    </div>
                    {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                      <div key={axis} className="flex items-center gap-2">
                        <span className="w-3.5 shrink-0 font-mono text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                          {axis}
                        </span>
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          step={1}
                          value={rot[idx]}
                          aria-label={`${bone} ${axis} degrees`}
                          onChange={(e) => {
                            const next: [number, number, number] = [rot[0], rot[1], rot[2]];
                            next[idx] = Number(e.target.value);
                            onSetBones({ bones: { [bone]: next } });
                          }}
                          className="h-5 flex-1 accent-[#1c6e69] dark:accent-[#52aaa5]"
                        />
                        <span className="w-10 shrink-0 text-right font-mono text-[11px] tabular-nums text-[#464c49] dark:text-[#b4bcba]">
                          {fmtDeg(rot[idx])}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Stamp Keyframe Footer */}
        <div className="space-y-2 border-t border-[#dcdfda] bg-[#f1f3ef] px-3.5 py-3 dark:border-[#3d4347] dark:bg-[#23272a]">
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-0.5">
              <span className="text-[10px] text-[#5c625f] dark:text-[#989e9b]">Mask</span>
              <select
                value={mask}
                onChange={(e) => {
                  const nextMask = e.target.value as PoseKeyframeMask;
                  setMask(nextMask);
                  onSetBones({ mask: nextMask });
                }}
                className="h-8 w-full rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-xs text-[#1c1f1e] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb]"
              >
                {MASK_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-[#5c625f] dark:text-[#989e9b]">Label</span>
              <input
                type="text"
                value={label}
                maxLength={60}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Two-hand heart"
                className="h-8 w-full rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-xs text-[#1c1f1e] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb]"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px] tabular-nums">
            <label className="space-y-0.5">
              <span className="font-sans text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                Start (s)
              </span>
              <input
                type="number"
                min={0}
                max={clipDuration}
                step={0.05}
                value={startSec}
                onChange={(e) => setStartSec(Math.max(0, Number(e.target.value) || 0))}
                className="h-8 w-full rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] dark:border-[#43494d] dark:bg-[#2c3033]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="font-sans text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                End (s)
              </span>
              <input
                type="number"
                min={0}
                max={clipDuration}
                step={0.05}
                value={endSec}
                onChange={(e) => setEndSec(Math.max(0, Number(e.target.value) || 0))}
                className="h-8 w-full rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] dark:border-[#43494d] dark:bg-[#2c3033]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="font-sans text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                Fade (s)
              </span>
              <input
                type="number"
                min={0}
                max={5}
                step={0.02}
                value={fadeSec}
                onChange={(e) => setFadeSec(Math.max(0, Number(e.target.value) || 0))}
                className="h-8 w-full rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] dark:border-[#43494d] dark:bg-[#2c3033]"
              />
            </label>
          </div>

          <button
            type="button"
            disabled={!hasActiveClip}
            onClick={() => {
              onStamp({
                startSec,
                endSec: Math.max(startSec + 0.08, endSec),
                fadeInSec: fadeSec,
                fadeOutSec: fadeSec,
                mask,
                label: label.trim() || undefined,
                exitAfterStamp: false,
              });
              setStampedNotice(true);
              window.setTimeout(() => setStampedNotice(false), 1800);
            }}
            className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-md bg-[#1c6e69] px-3 text-xs font-medium text-white transition-colors hover:bg-[#175c58] disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#4b9e99] dark:text-[#121616] dark:hover:bg-[#5cb0ab]"
          >
            {stampedNotice ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span>Stamped into clip</span>
              </>
            ) : (
              <>
                <Stamp className="h-3.5 w-3.5" />
                <span>
                  {hasActiveClip ? 'Stamp keyframe into clip' : 'Load an animation to stamp'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
