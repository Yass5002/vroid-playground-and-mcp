import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  Download,
  Plus,
  RotateCcw,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  HAND_PRESET_IDS,
  LIMB_ROLL_BONE_KEYS,
  VRM_PRESET_EXPRESSION_NAMES,
  createHandTargetFromTemplate,
  hasActivePolishEdits,
  type ActiveHandPresetId,
  type AnimationRetargetSummary,
  type ClipDiagnosticsReport,
  type ExpressionTrackWindow,
  type FootPinConstraint,
  type FootPinMode,
  type FootPinTarget,
  type GroundingMode,
  type HandGestureTemplateId,
  type HandPalmMode,
  type HandPoseWindow,
  type HandPresetId,
  type HandTargetConstraint,
  type HandTargetSpace,
  type LimbRollBoneKey,
  type PoseKeyframe,
  type PoseKeyframeMask,
  type PoseTweak,
  type RetargetConfig,
  type VrmHumanBoneName,
} from '../core';

export interface RetargetExportOptions {
  includeLayers: boolean;
  includeLookExpressions: boolean;
  optimize: boolean;
}

interface RetargetModalProps {
  open: boolean;
  summary: AnimationRetargetSummary | null;
  diagnostics: ClipDiagnosticsReport | null;
  error: string | null;
  currentTimeSec: number;
  activeLayerCount: number;
  hasActiveModel: boolean;
  onClose: () => void;
  onOpenPose: () => void;
  onOpenSculptAt?: (clipId: string, timeSec: number, mask?: PoseKeyframeMask) => void;
  onUpdateConfig: (clipId: string, patch: Partial<RetargetConfig>) => void;
  onAutoPolish: (clipId: string) => void;
  onResetConfig: (clipId: string) => void;
  onExportVrma: (clipId: string, options?: RetargetExportOptions) => void;
}

const LIMB_ROLL_LABELS: Record<LimbRollBoneKey, string> = {
  leftUpperArm: 'Left upper arm',
  leftLowerArm: 'Left forearm',
  leftHand: 'Left hand',
  rightUpperArm: 'Right upper arm',
  rightLowerArm: 'Right forearm',
  rightHand: 'Right hand',
  leftFoot: 'Left foot',
  rightFoot: 'Right foot',
};

const HAND_PRESET_LABELS: Record<HandPresetId, string> = {
  original: 'Original',
  relaxed: 'Relaxed',
  open: 'Open',
  fist: 'Fist',
  point: 'Point',
  peace: 'Peace',
  pinch: 'Pinch',
  heart: 'Heart',
};

const ACTIVE_HAND_PRESETS: ActiveHandPresetId[] = [
  'relaxed',
  'open',
  'fist',
  'point',
  'peace',
  'pinch',
  'heart',
];

const HAND_GESTURE_TEMPLATES: ReadonlyArray<{ id: HandGestureTemplateId; label: string }> = [
  { id: 'heart', label: 'Heart' },
  { id: 'explainOpen', label: 'Talking open' },
  { id: 'chinThink', label: 'Chin think' },
  { id: 'prayer', label: 'Prayer' },
  { id: 'wave', label: 'Wave' },
  { id: 'hipRest', label: 'Hip rest' },
];

const HAND_TARGET_SPACES: ReadonlyArray<{ id: HandTargetSpace; label: string }> = [
  { id: 'chest', label: 'Chest' },
  { id: 'upperChest', label: 'Upper chest' },
  { id: 'head', label: 'Head' },
  { id: 'mouth', label: 'Mouth' },
  { id: 'hips', label: 'Hips' },
  { id: 'world', label: 'World' },
];

const HAND_PALM_MODES: ReadonlyArray<{ id: HandPalmMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'forward', label: 'Forward' },
  { id: 'inward', label: 'Inward' },
  { id: 'towardBody', label: 'Toward body' },
  { id: 'up', label: 'Up' },
  { id: 'down', label: 'Down' },
];

const QUICK_YAW_OPTIONS = [0, -90, 90, 180] as const;

const COMMON_EXPRESSIONS = [
  'happy',
  'relaxed',
  'sad',
  'angry',
  'surprised',
  'blink',
  'blinkLeft',
  'blinkRight',
  'aa',
  'ih',
  'ou',
  'ee',
  'oh',
] as const;

function fmtSignedDeg(deg: number): string {
  const rounded = Math.round(deg);
  return rounded > 0 ? `+${rounded}°` : `${rounded}°`;
}

function fmtSignedCm(meters: number): string {
  const cm = meters * 100;
  return `${cm >= 0 ? '+' : ''}${cm.toFixed(1)}cm`;
}

export function RetargetModal({
  open,
  summary,
  diagnostics,
  error,
  currentTimeSec,
  activeLayerCount,
  hasActiveModel,
  onClose,
  onOpenPose,
  onOpenSculptAt,
  onUpdateConfig,
  onAutoPolish,
  onResetConfig,
  onExportVrma,
}: RetargetModalProps) {
  const [groundingOpen, setGroundingOpen] = useState(true);
  const [denoiseOpen, setDenoiseOpen] = useState(false);
  const [handsFaceOpen, setHandsFaceOpen] = useState(false);
  const [footPinsOpen, setFootPinsOpen] = useState(false);
  const [handTargetsOpen, setHandTargetsOpen] = useState(false);
  const [poseKeyframesOpen, setPoseKeyframesOpen] = useState(false);
  const [tweaksOpen, setTweaksOpen] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [rollOpen, setRollOpen] = useState(false);
  const [bonesOpen, setBonesOpen] = useState(false);
  const [boneFilter, setBoneFilter] = useState<'all' | 'matched' | 'unmapped'>('all');
  const [exportIncludeLayers, setExportIncludeLayers] = useState(true);
  const [exportIncludeLook, setExportIncludeLook] = useState(false);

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

  const matchedBySource = useMemo(() => {
    const map = new Map<string, { vrmBone: VrmHumanBoneName; source: 'profile' | 'override' }>();
    if (!summary) return map;
    for (const entry of summary.mappingReport.matched) {
      map.set(entry.sourceName, { vrmBone: entry.vrmBone, source: entry.source });
    }
    return map;
  }, [summary]);

  const filteredSourceBones = useMemo(() => {
    if (!summary) return [];
    return summary.sourceBones.filter((name) => {
      const isMatched = matchedBySource.has(name);
      if (boneFilter === 'matched') return isMatched;
      if (boneFilter === 'unmapped') return !isMatched;
      return true;
    });
  }, [summary, matchedBySource, boneFilter]);

  if (!open || !summary) return null;

  const { config, mappingReport, applied } = summary;
  const modified = hasActivePolishEdits(config);
  const activeRollCount = Object.values(config.limbRollOffsetsDeg).filter(
    (v) => typeof v === 'number' && Math.abs(v) > 1e-4,
  ).length;
  const clipDuration = applied?.duration ?? 4;
  const sourceDuration = applied?.sourceDuration ?? clipDuration;

  const groundingSummaryText = (() => {
    const parts: string[] = [];
    if (Math.abs(config.rootYawDeg) > 0.5) parts.push(fmtSignedDeg(config.rootYawDeg));
    if (config.grounding.mode !== 'off') parts.push(config.grounding.mode);
    if (config.inPlace) parts.push('in-place');
    return parts.join(' · ');
  })();

  const handsFaceSummaryText = (() => {
    const parts: string[] = [];
    if (config.hands.leftPreset !== 'original' || config.hands.rightPreset !== 'original') {
      parts.push(
        config.hands.leftPreset === config.hands.rightPreset
          ? config.hands.leftPreset
          : `${config.hands.leftPreset}/${config.hands.rightPreset}`,
      );
    } else if (config.hands.windows.some((w) => w.enabled)) {
      parts.push(`${config.hands.windows.filter((w) => w.enabled).length} hand`);
    }
    if (config.face.autoBlink) parts.push('blink');
    const activeExprs = config.face.expressions.filter((e) => e.enabled && e.peakWeight > 0.01);
    if (activeExprs.length > 0) parts.push(`${activeExprs.length} expr`);
    return parts.join(' · ');
  })();

  const handleBoneOverrideChange = (sourceName: string, nextVal: string) => {
    const nextOverrides: Record<string, VrmHumanBoneName | null> = {
      ...config.boneMapOverrides,
    };
    if (nextVal === '__unmapped__') {
      nextOverrides[sourceName] = null;
    } else {
      nextOverrides[sourceName] = nextVal as VrmHumanBoneName;
    }
    onUpdateConfig(summary.clipId, { boneMapOverrides: nextOverrides });
  };

  const handleGroundingChange = (patch: Partial<RetargetConfig['grounding']>) => {
    const next = { ...config.grounding, ...patch };
    onUpdateConfig(summary.clipId, {
      grounding: next,
      floorClamp: next.mode !== 'off',
    });
  };

  const handleDenoiseChange = (patch: Partial<RetargetConfig['denoise']>) => {
    onUpdateConfig(summary.clipId, {
      denoise: { ...config.denoise, ...patch },
    });
  };

  const handleHandsChange = (patch: Partial<RetargetConfig['hands']>) => {
    onUpdateConfig(summary.clipId, {
      hands: { ...config.hands, ...patch },
    });
  };

  const handleFaceChange = (patch: Partial<RetargetConfig['face']>) => {
    onUpdateConfig(summary.clipId, {
      face: { ...config.face, ...patch },
    });
  };

  const handleAddHandWindow = () => {
    const center = Math.max(0, Math.min(clipDuration, currentTimeSec));
    const startSec = Math.round(Math.max(0, center - 0.4) * 100) / 100;
    const endSec =
      Math.round(Math.min(clipDuration, Math.max(startSec + 0.5, center + 0.8)) * 100) / 100;
    const nextWin: HandPoseWindow = {
      id: `hand-${Date.now().toString(36)}`,
      hand: 'both',
      preset: 'open',
      strength: 1,
      startSec,
      endSec,
      fadeInSec: 0.2,
      fadeOutSec: 0.2,
      ease: 'smoothstep',
      enabled: true,
    };
    setHandsFaceOpen(true);
    handleHandsChange({ windows: [...config.hands.windows, nextWin] });
  };

  const handleUpdateHandWindow = (id: string, patch: Partial<HandPoseWindow>) => {
    const next = config.hands.windows.map((w) => (w.id === id ? { ...w, ...patch } : w));
    handleHandsChange({ windows: next });
  };

  const handleDeleteHandWindow = (id: string) => {
    handleHandsChange({ windows: config.hands.windows.filter((w) => w.id !== id) });
  };

  const handleAddExpressionWindow = () => {
    const center = Math.max(0, Math.min(clipDuration, currentTimeSec));
    const startSec = Math.round(Math.max(0, center - 0.3) * 100) / 100;
    const endSec =
      Math.round(Math.min(clipDuration, Math.max(startSec + 0.8, center + 1.2)) * 100) / 100;
    const nextExpr: ExpressionTrackWindow = {
      id: `expr-${Date.now().toString(36)}`,
      expression: 'happy',
      peakWeight: 0.65,
      startSec,
      endSec,
      fadeInSec: 0.25,
      fadeOutSec: 0.3,
      ease: 'smoothstep',
      enabled: true,
    };
    setHandsFaceOpen(true);
    handleFaceChange({ expressions: [...config.face.expressions, nextExpr] });
  };

  const handleUpdateExpressionWindow = (id: string, patch: Partial<ExpressionTrackWindow>) => {
    const next = config.face.expressions.map((e) => (e.id === id ? { ...e, ...patch } : e));
    handleFaceChange({ expressions: next });
  };

  const handleDeleteExpressionWindow = (id: string) => {
    handleFaceChange({ expressions: config.face.expressions.filter((e) => e.id !== id) });
  };

  const handleAddPoseTweak = () => {
    const center = Math.max(0, Math.min(clipDuration, currentTimeSec));
    const startSec = Math.round(Math.max(0, center - 0.5) * 100) / 100;
    const endSec =
      Math.round(Math.min(clipDuration, Math.max(startSec + 0.4, center + 0.5)) * 100) / 100;
    const nextTweak: PoseTweak = {
      id: `tweak-${Date.now().toString(36)}`,
      bone: 'leftLowerArm',
      startSec,
      endSec,
      fadeInSec: 0.25,
      fadeOutSec: 0.25,
      rotationDeg: [0, 0, 0],
      space: 'local',
      ease: 'smoothstep',
      enabled: true,
    };
    setTweaksOpen(true);
    onUpdateConfig(summary.clipId, { poseTweaks: [...config.poseTweaks, nextTweak] });
  };

  const handleUpdatePoseTweak = (id: string, patch: Partial<PoseTweak>) => {
    const next = config.poseTweaks.map((tw) => (tw.id === id ? { ...tw, ...patch } : tw));
    onUpdateConfig(summary.clipId, { poseTweaks: next });
  };

  const handleDeletePoseTweak = (id: string) => {
    const next = config.poseTweaks.filter((tw) => tw.id !== id);
    onUpdateConfig(summary.clipId, { poseTweaks: next });
  };

  const handleAddFootPin = (foot: FootPinTarget, mode: FootPinMode) => {
    const center = Math.max(0, Math.min(clipDuration, currentTimeSec));
    const startSec = Math.round(Math.max(0, center - 0.15) * 100) / 100;
    const endSec =
      Math.round(Math.min(clipDuration, Math.max(startSec + 0.45, center + 0.55)) * 100) / 100;
    const nextPin: FootPinConstraint = {
      id: `fpin-${Date.now().toString(36)}`,
      foot,
      mode,
      startSec,
      endSec,
      fadeInSec: mode === 'airborne' ? 0.08 : 0.12,
      fadeOutSec: mode === 'airborne' ? 0.08 : 0.12,
      floorYMm: 0,
      lockXZ: mode === 'plant',
      ankleLevel: mode === 'plant',
      gravityMps2: 9.81,
      ease: 'smoothstep',
      enabled: true,
    };
    setFootPinsOpen(true);
    onUpdateConfig(summary.clipId, { footPins: [...config.footPins, nextPin] });
  };

  const handleUpdateFootPin = (id: string, patch: Partial<FootPinConstraint>) => {
    const next = config.footPins.map((pin) => (pin.id === id ? { ...pin, ...patch } : pin));
    onUpdateConfig(summary.clipId, { footPins: next });
  };

  const handleDeleteFootPin = (id: string) => {
    onUpdateConfig(summary.clipId, {
      footPins: config.footPins.filter((pin) => pin.id !== id),
    });
  };

  const handleAddHandTargetTemplate = (template: HandGestureTemplateId) => {
    const center = Math.max(0, Math.min(clipDuration, currentTimeSec));
    const startSec = Math.round(Math.max(0, center - 0.15) * 100) / 100;
    const endSec =
      Math.round(Math.min(clipDuration, Math.max(startSec + 0.8, center + 1.05)) * 100) / 100;
    const nextTarget = createHandTargetFromTemplate(template, {
      startSec,
      endSec,
    });
    setHandTargetsOpen(true);
    onUpdateConfig(summary.clipId, { handTargets: [...config.handTargets, nextTarget] });
  };

  const handleUpdateHandTarget = (id: string, patch: Partial<HandTargetConstraint>) => {
    const next = config.handTargets.map((target) =>
      target.id === id ? { ...target, ...patch } : target,
    );
    onUpdateConfig(summary.clipId, { handTargets: next });
  };

  const handleDeleteHandTarget = (id: string) => {
    onUpdateConfig(summary.clipId, {
      handTargets: config.handTargets.filter((target) => target.id !== id),
    });
  };

  const handleCleanupChange = (patch: Partial<RetargetConfig['cleanup']>) => {
    onUpdateConfig(summary.clipId, {
      cleanup: { ...config.cleanup, ...patch },
    });
  };

  const triggerExport = () => {
    onExportVrma(summary.clipId, {
      includeLayers: exportIncludeLayers,
      includeLookExpressions: exportIncludeLook,
      optimize: config.cleanup.decimateEnabled,
    });
  };

  const diagFacingBad = Boolean(diagnostics && diagnostics.isBackwards);
  const diagFloorBad = Boolean(
    diagnostics &&
      (diagnostics.floatingFrameRatio > 0.25 ||
        diagnostics.sinkingFrameRatio > 0.15 ||
        Math.abs(diagnostics.medianSoleClearanceM) > 0.03),
  );
  const diagSpikesBad = Boolean(diagnostics && diagnostics.spikeCount > 0);
  const diagHasFixes = Boolean(diagnostics?.hasRecommendedFixes);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Polish animation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/25 p-3 md:pointer-events-none md:items-start md:justify-end md:bg-transparent md:p-4 md:pt-[70px]"
    >
      <div className="pointer-events-auto flex max-h-[84dvh] w-full max-w-[440px] flex-col rounded-lg border border-[#cfd3cd] bg-[#f7f8f6] text-[#1c1f1e] shadow-sm md:max-h-[calc(100dvh-100px)] md:w-[392px] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb]">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[#dcdfda] px-4 py-3 dark:border-[#3d4347]">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{summary.name}</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 font-mono text-[11px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
              <span>{summary.format.toUpperCase()}</span>
              <span>·</span>
              <span>
                {summary.isNativeVrm
                  ? `${mappingReport.matchedCount} bones`
                  : `${mappingReport.matchedCount}/${mappingReport.sourceBoneCount} bones`}
              </span>
              {applied && (
                <>
                  <span>·</span>
                  <span>{applied.duration.toFixed(2)}s</span>
                </>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {hasActiveModel && (
              <button
                type="button"
                onClick={onOpenPose}
                aria-label="Pose telemetry"
                title="Pose telemetry"
                className="flex h-11 items-center gap-1 rounded-md border border-[#d4d7d1] bg-[#f7f8f6] px-2 text-xs font-medium text-[#1c1f1e] whitespace-nowrap hover:bg-[#e7e9e5] md:h-8 dark:border-[#43494d] dark:bg-[#272b2e] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
              >
                <Crosshair className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Pose</span>
              </button>
            )}
            {modified && (
              <button
                type="button"
                onClick={() => onResetConfig(summary.clipId)}
                aria-label="Reset polish settings"
                title="Reset polish settings"
                className="flex h-11 w-11 items-center justify-center rounded-md border border-[#d4d7d1] bg-[#f7f8f6] text-xs font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:h-8 md:w-8 dark:border-[#43494d] dark:bg-[#272b2e] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={triggerExport}
              title="Export .vrma"
              className="flex h-11 items-center gap-1 rounded-md bg-[#1c6e69] px-2.5 text-xs font-medium text-[#f7f8f6] whitespace-nowrap hover:bg-[#175c58] md:h-8 dark:bg-[#3a8f8a] dark:text-[#15181a] dark:hover:bg-[#49a09b]"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span>.vrma</span>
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

        {/* Raw/Polished A/B toggle + Auto-Polish toolbar + inline diagnostics */}
        <div className="space-y-2 border-b border-[#dcdfda] bg-[#f1f3ef] px-4 py-2.5 dark:border-[#3d4347] dark:bg-[#25292c]">
          <div className="flex items-center justify-between gap-2">
            <div
              role="radiogroup"
              aria-label="Preview mode"
              className="inline-flex rounded-md border border-[#d4d7d1] bg-[#e5e7e3] p-0.5 dark:border-[#43494d] dark:bg-[#1e2124]"
            >
              {(
                [
                  { id: true, label: 'Raw' },
                  { id: false, label: 'Polished' },
                ] as const
              ).map((opt) => {
                const selected = config.bypassRaw === opt.id;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => onUpdateConfig(summary.clipId, { bypassRaw: opt.id })}
                    className={`min-h-[34px] rounded px-2.5 text-[11px] font-medium whitespace-nowrap transition-colors md:min-h-[26px] ${
                      selected
                        ? 'bg-[#f7f8f6] text-[#1c1f1e] shadow-2xs dark:bg-[#353b3f] dark:text-[#ecefeb]'
                        : 'text-[#5c625f] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:text-[#ecefeb]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => onAutoPolish(summary.clipId)}
              title="Apply recommended orientation, grounding, denoise, and natural hands/blink"
              className={`flex min-h-[38px] items-center gap-1.5 rounded-md px-3 text-xs font-medium whitespace-nowrap transition-colors md:min-h-[30px] ${
                diagHasFixes
                  ? 'bg-[#1c6e69] text-[#f7f8f6] hover:bg-[#175c58] dark:bg-[#3a8f8a] dark:text-[#15181a] dark:hover:bg-[#49a09b]'
                  : 'border border-[#d4d7d1] bg-[#f7f8f6] text-[#1c1f1e] hover:bg-[#e7e9e5] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]'
              }`}
            >
              <Wand2 className="h-3.5 w-3.5 shrink-0" />
              <span>Auto-Polish</span>
            </button>
          </div>

          {diagnostics && (
            <div className="space-y-0.5 font-mono text-[11px] leading-snug tabular-nums">
              <div className="flex flex-wrap items-center gap-x-1.5 text-[#5c625f] dark:text-[#989e9b]">
                <span className={diagFacingBad ? 'text-[#a93b32] dark:text-[#e3827a]' : undefined}>
                  Facing {fmtSignedDeg(diagnostics.facingAngleDeg)}
                </span>
                <span>·</span>
                <span className={diagFloorBad ? 'text-[#a93b32] dark:text-[#e3827a]' : undefined}>
                  Floor {fmtSignedCm(diagnostics.medianSoleClearanceM)}
                </span>
                {Math.abs(diagnostics.verticalDriftM) > 0.015 && (
                  <>
                    <span>·</span>
                    <span className="text-[#a93b32] dark:text-[#e3827a]">
                      Drift {fmtSignedCm(diagnostics.verticalDriftM)}
                    </span>
                  </>
                )}
                <span>·</span>
                <span className={diagSpikesBad ? 'text-[#a93b32] dark:text-[#e3827a]' : undefined}>
                  {diagnostics.spikeCount} spike{diagnostics.spikeCount === 1 ? '' : 's'}
                </span>
              </div>

              <div className="font-sans text-[11px]">
                {diagnostics.issues.length > 0 ? (
                  <span className="text-[#5c625f] dark:text-[#989e9b]">
                    {diagnostics.issues.map((issue, idx) => (
                      <span key={issue.id}>
                        {idx > 0 ? ' · ' : ''}
                        <span
                          title={issue.detail}
                          className={
                            issue.severity === 'error'
                              ? 'font-medium text-[#a93b32] dark:text-[#e3827a]'
                              : issue.severity === 'warn'
                                ? 'text-[#8c5a18] dark:text-[#dfb26a]'
                                : 'text-[#5c625f] dark:text-[#989e9b]'
                          }
                        >
                          {issue.label}
                        </span>
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="text-[#1c6e69] dark:text-[#52aaa5]">
                    Ready · Grounded · Smooth
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Scrollable accordion body */}
        <div className="bench-scroll flex-1 space-y-2.5 overflow-y-auto p-4">
          {error && (
            <div className="rounded-md border border-[#d8a7a7] bg-[#f7ecec] px-3 py-2 text-xs text-[#8a2e2e] dark:border-[#6e3e3e] dark:bg-[#3b2626] dark:text-[#f2b3b3]">
              {error}
            </div>
          )}

          {/* 1. Orientation & Grounding */}
          <div className="rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:border-[#3d4347] dark:bg-[#272b2e]">
            <button
              type="button"
              onClick={() => setGroundingOpen((v) => !v)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium md:min-h-[38px]"
            >
              <div className="flex items-center gap-1.5">
                {groundingOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                )}
                <span>Orientation &amp; grounding</span>
              </div>
              {groundingSummaryText && (
                <span className="truncate font-mono text-[11px] tabular-nums text-[#1c6e69] dark:text-[#52aaa5]">
                  {groundingSummaryText}
                </span>
              )}
            </button>

            {groundingOpen && (
              <div className="divide-y divide-[#e4e6e2] border-t border-[#e4e6e2] dark:divide-[#383e42] dark:border-[#383e42]">
                {/* Root yaw */}
                <div className="space-y-2 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium">Root yaw</span>
                    <div className="inline-flex rounded-md border border-[#d4d7d1] bg-[#ebece9] p-0.5 dark:border-[#43494d] dark:bg-[#222629]">
                      {QUICK_YAW_OPTIONS.map((deg) => {
                        const active = Math.abs(config.rootYawDeg - deg) < 0.5;
                        return (
                          <button
                            key={deg}
                            type="button"
                            onClick={() => onUpdateConfig(summary.clipId, { rootYawDeg: deg })}
                            className={`min-h-[30px] rounded px-2 font-mono text-[11px] tabular-nums transition-colors md:min-h-[24px] ${
                              active
                                ? 'bg-[#f7f8f6] text-[#1c1f1e] shadow-2xs dark:bg-[#353b3f] dark:text-[#ecefeb]'
                                : 'text-[#5c625f] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:text-[#ecefeb]'
                            }`}
                          >
                            {deg > 0 ? `+${deg}°` : `${deg}°`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={1}
                      value={config.rootYawDeg}
                      aria-label="Root yaw degrees"
                      onChange={(e) =>
                        onUpdateConfig(summary.clipId, { rootYawDeg: Number(e.target.value) })
                      }
                      className="h-6 flex-1 accent-[#1c6e69] dark:accent-[#52aaa5]"
                    />
                    <span className="w-11 text-right font-mono text-[11px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                      {fmtSignedDeg(config.rootYawDeg)}
                    </span>
                  </div>
                </div>

                {/* Center X/Z & In-place */}
                <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3 py-2 md:min-h-[38px]">
                  <span className="text-xs font-medium">Center X/Z at origin</span>
                  <input
                    type="checkbox"
                    checked={config.centerOriginXZ}
                    onChange={(e) =>
                      onUpdateConfig(summary.clipId, { centerOriginXZ: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#1c6e69] dark:accent-[#52aaa5]"
                  />
                </label>

                <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3 py-2 md:min-h-[38px]">
                  <span className="text-xs font-medium">In-place</span>
                  <input
                    type="checkbox"
                    checked={config.inPlace}
                    onChange={(e) => onUpdateConfig(summary.clipId, { inPlace: e.target.checked })}
                    className="h-4 w-4 accent-[#1c6e69] dark:accent-[#52aaa5]"
                  />
                </label>

                {/* Floor grounding mode */}
                <div className="space-y-2.5 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium">Floor ground</span>
                      {applied && Math.abs(applied.groundingOffsetY) > 0.001 && (
                        <span className="font-mono text-[11px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                          {applied.groundingOffsetY >= 0 ? '+' : ''}
                          {Math.round(applied.groundingOffsetY * 1000)}mm
                        </span>
                      )}
                    </div>
                    <div className="inline-flex rounded-md border border-[#d4d7d1] bg-[#ebece9] p-0.5 dark:border-[#43494d] dark:bg-[#222629]">
                      {(
                        [
                          { id: 'off', label: 'Off' },
                          { id: 'clamp', label: 'Clamp' },
                          { id: 'ground', label: 'Ground' },
                        ] as ReadonlyArray<{ id: GroundingMode; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleGroundingChange({ mode: opt.id })}
                          className={`min-h-[30px] rounded px-2 text-[11px] font-medium transition-colors md:min-h-[24px] ${
                            config.grounding.mode === opt.id
                              ? 'bg-[#f7f8f6] text-[#1c1f1e] shadow-2xs dark:bg-[#353b3f] dark:text-[#ecefeb]'
                              : 'text-[#5c625f] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:text-[#ecefeb]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {config.grounding.mode !== 'off' && (
                    <div className="space-y-2 pt-0.5">
                      <label className="flex min-h-[34px] cursor-pointer items-center justify-between gap-2">
                        <span className="text-[11px] text-[#5c625f] dark:text-[#989e9b]">
                          Remove vertical drift
                        </span>
                        <input
                          type="checkbox"
                          checked={config.grounding.removeDrift}
                          onChange={(e) =>
                            handleGroundingChange({ removeDrift: e.target.checked })
                          }
                          className="h-4 w-4 accent-[#1c6e69] dark:accent-[#52aaa5]"
                        />
                      </label>

                      <div className="space-y-0.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#5c625f] dark:text-[#989e9b]">Sole offset</span>
                          <span className="font-mono tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                            {config.grounding.footOffsetMm > 0
                              ? `+${Math.round(config.grounding.footOffsetMm)}mm`
                              : `${Math.round(config.grounding.footOffsetMm)}mm`}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-120}
                          max={120}
                          step={1}
                          value={config.grounding.footOffsetMm}
                          aria-label="Sole offset millimeters"
                          onChange={(e) =>
                            handleGroundingChange({ footOffsetMm: Number(e.target.value) })
                          }
                          className="h-6 w-full accent-[#1c6e69] dark:accent-[#52aaa5]"
                        />
                      </div>

                      <div className="space-y-0.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#5c625f] dark:text-[#989e9b]">Anti-skate</span>
                          <span className="font-mono tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                            {Math.round(config.grounding.antiSkate * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={config.grounding.antiSkate}
                          aria-label="Anti-skate strength"
                          onChange={(e) =>
                            handleGroundingChange({ antiSkate: Number(e.target.value) })
                          }
                          className="h-6 w-full accent-[#1c6e69] dark:accent-[#52aaa5]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Hips scale */}
                <div className="space-y-2 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium">Hips scale</span>
                      {applied && (
                        <span className="font-mono text-[11px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                          {applied.appliedHipsScale.toFixed(2)}×
                        </span>
                      )}
                    </div>
                    <div className="inline-flex rounded-md border border-[#d4d7d1] bg-[#ebece9] p-0.5 dark:border-[#43494d] dark:bg-[#222629]">
                      {(['auto', 'manual'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => onUpdateConfig(summary.clipId, { hipsScaleMode: mode })}
                          className={`min-h-[30px] rounded px-2.5 text-[11px] font-medium capitalize transition-colors md:min-h-[24px] ${
                            config.hipsScaleMode === mode
                              ? 'bg-[#f7f8f6] text-[#1c1f1e] shadow-2xs dark:bg-[#353b3f] dark:text-[#ecefeb]'
                              : 'text-[#5c625f] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:text-[#ecefeb]'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>

                  {config.hipsScaleMode === 'manual' && (
                    <div className="flex items-center gap-2.5">
                      <input
                        type="range"
                        min={0.5}
                        max={1.8}
                        step={0.01}
                        value={config.hipsScale}
                        aria-label="Hips scale"
                        onChange={(e) =>
                          onUpdateConfig(summary.clipId, {
                            hipsScaleMode: 'manual',
                            hipsScale: Number(e.target.value),
                          })
                        }
                        className="h-6 flex-1 accent-[#1c6e69] dark:accent-[#52aaa5]"
                      />
                      <span className="w-11 text-right font-mono text-[11px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                        {config.hipsScale.toFixed(2)}×
                      </span>
                    </div>
                  )}
                </div>

                {/* Foreign rig retarget options (hidden on native .vrma/.json) */}
                {!summary.isNativeVrm && (
                  <>
                    <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3 py-2 md:min-h-[38px]">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium">T-pose align</span>
                        {applied && applied.aPoseAlignedBones.length > 0 && (
                          <span className="font-mono text-[11px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                            {applied.aPoseAlignedBones.length} limb
                            {applied.aPoseAlignedBones.length === 1 ? '' : 's'}
                          </span>
                        )}
                      </div>
                      <input
                        type="checkbox"
                        checked={config.autoTPoseAlign}
                        onChange={(e) =>
                          onUpdateConfig(summary.clipId, { autoTPoseAlign: e.target.checked })
                        }
                        className="h-4 w-4 accent-[#1c6e69] dark:accent-[#52aaa5]"
                      />
                    </label>

                    <div className="flex min-h-[44px] items-center justify-between gap-2 px-3 py-2 md:min-h-[38px]">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium">Spine fold</span>
                        {applied?.foldedUpperChest && (
                          <span className="font-mono text-[11px] text-[#1c6e69] dark:text-[#52aaa5]">
                            active
                          </span>
                        )}
                      </div>
                      <div className="inline-flex rounded-md border border-[#d4d7d1] bg-[#ebece9] p-0.5 dark:border-[#43494d] dark:bg-[#222629]">
                        {(
                          [
                            { id: 'auto', label: 'Auto' },
                            { id: 'always', label: 'Fold' },
                            { id: 'never', label: 'Off' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => onUpdateConfig(summary.clipId, { spineFoldMode: opt.id })}
                            className={`min-h-[30px] rounded px-2 text-[11px] font-medium transition-colors md:min-h-[24px] ${
                              config.spineFoldMode === opt.id
                                ? 'bg-[#f7f8f6] text-[#1c1f1e] shadow-2xs dark:bg-[#353b3f] dark:text-[#ecefeb]'
                                : 'text-[#5c625f] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:text-[#ecefeb]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* 2. Denoise & Spikes */}
          <div className="rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:border-[#3d4347] dark:bg-[#272b2e]">
            <button
              type="button"
              onClick={() => setDenoiseOpen((v) => !v)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium md:min-h-[38px]"
            >
              <div className="flex items-center gap-1.5">
                {denoiseOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                )}
                <span>Denoise &amp; spikes</span>
              </div>
              {config.denoise.enabled && (
                <span className="font-mono text-[11px] tabular-nums text-[#1c6e69] dark:text-[#52aaa5]">
                  {applied && applied.spikesRemoved > 0
                    ? `${applied.spikesRemoved} fixed`
                    : `${Math.round(config.denoise.smoothStrength * 100)}%`}
                </span>
              )}
            </button>

            {denoiseOpen && (
              <div className="space-y-3 border-t border-[#e4e6e2] p-3 dark:border-[#383e42]">
                <label className="flex min-h-[36px] cursor-pointer items-center justify-between gap-2">
                  <span className="text-xs font-medium">Enable denoise</span>
                  <input
                    type="checkbox"
                    checked={config.denoise.enabled}
                    onChange={(e) => handleDenoiseChange({ enabled: e.target.checked })}
                    className="h-4 w-4 accent-[#1c6e69] dark:accent-[#52aaa5]"
                  />
                </label>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#5c625f] dark:text-[#989e9b]">Spike clamp</span>
                    <span className="font-mono tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                      {config.denoise.spikeThresholdDeg.toFixed(0)}°/f
                    </span>
                  </div>
                  <input
                    type="range"
                    min={6}
                    max={60}
                    step={1}
                    value={config.denoise.spikeThresholdDeg}
                    aria-label="Spike threshold degrees per frame"
                    onChange={(e) =>
                      handleDenoiseChange({
                        enabled: true,
                        spikeThresholdDeg: Number(e.target.value),
                      })
                    }
                    className="h-6 w-full accent-[#1c6e69] dark:accent-[#52aaa5]"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#5c625f] dark:text-[#989e9b]">Adaptive smoothing</span>
                    <span className="font-mono tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                      {Math.round(config.denoise.smoothStrength * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={config.denoise.smoothStrength}
                    aria-label="Adaptive quaternion smoothing"
                    onChange={(e) =>
                      handleDenoiseChange({
                        enabled: true,
                        smoothStrength: Number(e.target.value),
                      })
                    }
                    className="h-6 w-full accent-[#1c6e69] dark:accent-[#52aaa5]"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#5c625f] dark:text-[#989e9b]">Root smoothing</span>
                    <span className="font-mono tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                      {Math.round(config.denoise.hipsSmoothStrength * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={config.denoise.hipsSmoothStrength}
                    aria-label="Root translation smoothing"
                    onChange={(e) =>
                      handleDenoiseChange({
                        enabled: true,
                        hipsSmoothStrength: Number(e.target.value),
                      })
                    }
                    className="h-6 w-full accent-[#1c6e69] dark:accent-[#52aaa5]"
                  />
                </div>
              </div>
            )}
          </div>

          {/* 3. Hands & Face */}
          <div className="rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:border-[#3d4347] dark:bg-[#272b2e]">
            <button
              type="button"
              onClick={() => setHandsFaceOpen((v) => !v)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium md:min-h-[38px]"
            >
              <div className="flex items-center gap-1.5">
                {handsFaceOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                )}
                <span>Hands &amp; face</span>
              </div>
              {handsFaceSummaryText && (
                <span className="truncate font-mono text-[11px] tabular-nums text-[#1c6e69] dark:text-[#52aaa5]">
                  {handsFaceSummaryText}
                </span>
              )}
            </button>

            {handsFaceOpen && (
              <div className="space-y-3 border-t border-[#e4e6e2] p-3 dark:border-[#383e42]">
                {/* Base hand presets */}
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#5c625f] dark:text-[#989e9b]">
                      Left hand
                    </span>
                    <select
                      value={config.hands.leftPreset}
                      aria-label="Left hand preset"
                      onChange={(e) =>
                        handleHandsChange({ leftPreset: e.target.value as HandPresetId })
                      }
                      className="h-9 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-2 text-xs text-[#1c1f1e] md:h-8 dark:border-[#43494d] dark:bg-[#222629] dark:text-[#ecefeb]"
                    >
                      {HAND_PRESET_IDS.map((preset) => (
                        <option key={preset} value={preset}>
                          {HAND_PRESET_LABELS[preset]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#5c625f] dark:text-[#989e9b]">
                      Right hand
                    </span>
                    <select
                      value={config.hands.rightPreset}
                      aria-label="Right hand preset"
                      onChange={(e) =>
                        handleHandsChange({ rightPreset: e.target.value as HandPresetId })
                      }
                      className="h-9 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-2 text-xs text-[#1c1f1e] md:h-8 dark:border-[#43494d] dark:bg-[#222629] dark:text-[#ecefeb]"
                    >
                      {HAND_PRESET_IDS.map((preset) => (
                        <option key={preset} value={preset}>
                          {HAND_PRESET_LABELS[preset]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {(config.hands.leftPreset !== 'original' ||
                  config.hands.rightPreset !== 'original') && (
                  <div className="space-y-2">
                    <div className="space-y-0.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#5c625f] dark:text-[#989e9b]">Hand strength</span>
                        <span className="font-mono tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                          {Math.round(config.hands.strength * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={config.hands.strength}
                        aria-label="Hand strength"
                        onChange={(e) =>
                          handleHandsChange({ strength: Number(e.target.value) })
                        }
                        className="h-6 w-full accent-[#1c6e69] dark:accent-[#52aaa5]"
                      />
                    </div>
                    <label className="flex min-h-[32px] cursor-pointer items-center justify-between gap-2">
                      <span className="text-[11px] text-[#5c625f] dark:text-[#989e9b]">
                        Override existing source fingers
                      </span>
                      <input
                        type="checkbox"
                        checked={config.hands.overrideExisting}
                        onChange={(e) =>
                          handleHandsChange({ overrideExisting: e.target.checked })
                        }
                        className="h-4 w-4 accent-[#1c6e69] dark:accent-[#52aaa5]"
                      />
                    </label>
                  </div>
                )}

                {/* Windowed hand overrides */}
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={handleAddHandWindow}
                    className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-2.5 text-xs font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:min-h-[30px] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add hand window at {currentTimeSec.toFixed(2)}s</span>
                  </button>

                  {config.hands.windows.map((win) => (
                    <div
                      key={win.id}
                      className="space-y-2 rounded-md border border-[#dcdfda] bg-[#f1f3ef] p-2.5 dark:border-[#3d4347] dark:bg-[#222629]"
                    >
                      <div className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={win.enabled}
                          aria-label={`Enable hand window ${win.preset}`}
                          onChange={(e) =>
                            handleUpdateHandWindow(win.id, { enabled: e.target.checked })
                          }
                          className="h-4 w-4 shrink-0 accent-[#1c6e69] dark:accent-[#52aaa5]"
                        />
                        <select
                          value={win.hand}
                          aria-label="Hand side"
                          onChange={(e) =>
                            handleUpdateHandWindow(win.id, {
                              hand: e.target.value as HandPoseWindow['hand'],
                            })
                          }
                          className="h-8 rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                        >
                          <option value="both">Both</option>
                          <option value="left">Left</option>
                          <option value="right">Right</option>
                        </select>
                        <select
                          value={win.preset}
                          aria-label="Window hand preset"
                          onChange={(e) =>
                            handleUpdateHandWindow(win.id, {
                              preset: e.target.value as ActiveHandPresetId,
                            })
                          }
                          className="h-8 min-w-0 flex-1 rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                        >
                          {ACTIVE_HAND_PRESETS.map((p) => (
                            <option key={p} value={p}>
                              {HAND_PRESET_LABELS[p]}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => handleDeleteHandWindow(win.id)}
                          aria-label="Delete hand window"
                          className="flex h-8 w-8 items-center justify-center rounded text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#a93b32] md:h-7 md:w-7 dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#e3827a]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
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
                            value={win.startSec}
                            onChange={(e) =>
                              handleUpdateHandWindow(win.id, {
                                startSec: Number(e.target.value) || 0,
                              })
                            }
                            className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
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
                            value={win.endSec}
                            onChange={(e) =>
                              handleUpdateHandWindow(win.id, {
                                endSec: Number(e.target.value) || 0,
                              })
                            }
                            className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="font-sans text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                            Strength
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={1}
                            step={0.1}
                            value={win.strength}
                            onChange={(e) =>
                              handleUpdateHandWindow(win.id, {
                                strength: Math.max(0, Math.min(1, Number(e.target.value) || 0)),
                              })
                            }
                            className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Divider to Face Acting */}
                <div className="border-t border-[#e4e6e2] pt-2.5 dark:border-[#383e42]">
                  <label className="flex min-h-[36px] cursor-pointer items-center justify-between gap-2">
                    <span className="text-xs font-medium">Auto-blink</span>
                    <input
                      type="checkbox"
                      checked={config.face.autoBlink}
                      onChange={(e) => handleFaceChange({ autoBlink: e.target.checked })}
                      className="h-4 w-4 accent-[#1c6e69] dark:accent-[#52aaa5]"
                    />
                  </label>

                  {config.face.autoBlink && (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <div className="space-y-0.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#5c625f] dark:text-[#989e9b]">Interval</span>
                          <span className="font-mono tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                            {config.face.blinkIntervalSec.toFixed(1)}s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={1.2}
                          max={8.0}
                          step={0.2}
                          value={config.face.blinkIntervalSec}
                          aria-label="Blink interval seconds"
                          onChange={(e) =>
                            handleFaceChange({ blinkIntervalSec: Number(e.target.value) })
                          }
                          className="h-6 w-full accent-[#1c6e69] dark:accent-[#52aaa5]"
                        />
                      </div>
                      <div className="space-y-0.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#5c625f] dark:text-[#989e9b]">Duration</span>
                          <span className="font-mono tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                            {Math.round(config.face.blinkDurationSec * 1000)}ms
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.08}
                          max={0.32}
                          step={0.01}
                          value={config.face.blinkDurationSec}
                          aria-label="Blink duration seconds"
                          onChange={(e) =>
                            handleFaceChange({ blinkDurationSec: Number(e.target.value) })
                          }
                          className="h-6 w-full accent-[#1c6e69] dark:accent-[#52aaa5]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Windowed facial expression tracks */}
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={handleAddExpressionWindow}
                    className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-2.5 text-xs font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:min-h-[30px] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add expression at {currentTimeSec.toFixed(2)}s</span>
                  </button>

                  {config.face.expressions.map((expr) => {
                    const isPreset = (VRM_PRESET_EXPRESSION_NAMES as readonly string[]).includes(
                      expr.expression,
                    );
                    return (
                      <div
                        key={expr.id}
                        className="space-y-2 rounded-md border border-[#dcdfda] bg-[#f1f3ef] p-2.5 dark:border-[#3d4347] dark:bg-[#222629]"
                      >
                        <div className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={expr.enabled}
                            aria-label={`Enable ${expr.expression} expression`}
                            onChange={(e) =>
                              handleUpdateExpressionWindow(expr.id, {
                                enabled: e.target.checked,
                              })
                            }
                            className="h-4 w-4 shrink-0 accent-[#1c6e69] dark:accent-[#52aaa5]"
                          />
                          <select
                            value={isPreset ? expr.expression : '__custom__'}
                            aria-label="Expression"
                            onChange={(e) => {
                              if (e.target.value !== '__custom__') {
                                handleUpdateExpressionWindow(expr.id, {
                                  expression: e.target.value,
                                });
                              }
                            }}
                            className="h-8 min-w-0 flex-1 rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 font-mono text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                          >
                            {COMMON_EXPRESSIONS.map((name) => (
                              <option key={name} value={name}>
                                {name}
                              </option>
                            ))}
                            {!isPreset && (
                              <option value="__custom__">{expr.expression}</option>
                            )}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleDeleteExpressionWindow(expr.id)}
                            aria-label="Delete expression"
                            className="flex h-8 w-8 items-center justify-center rounded text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#a93b32] md:h-7 md:w-7 dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#e3827a]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                            Peak
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={expr.peakWeight}
                            aria-label={`${expr.expression} peak weight`}
                            onChange={(e) =>
                              handleUpdateExpressionWindow(expr.id, {
                                peakWeight: Number(e.target.value),
                              })
                            }
                            className="h-5 flex-1 accent-[#1c6e69] dark:accent-[#52aaa5]"
                          />
                          <span className="w-10 text-right font-mono text-[11px] tabular-nums text-[#1c6e69] dark:text-[#52aaa5]">
                            {Math.round(expr.peakWeight * 100)}%
                          </span>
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
                              value={expr.startSec}
                              onChange={(e) =>
                                handleUpdateExpressionWindow(expr.id, {
                                  startSec: Number(e.target.value) || 0,
                                })
                              }
                              className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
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
                              value={expr.endSec}
                              onChange={(e) =>
                                handleUpdateExpressionWindow(expr.id, {
                                  endSec: Number(e.target.value) || 0,
                                })
                              }
                              className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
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
                              step={0.05}
                              value={expr.fadeInSec}
                              onChange={(e) => {
                                const v = Math.max(0, Number(e.target.value) || 0);
                                handleUpdateExpressionWindow(expr.id, {
                                  fadeInSec: v,
                                  fadeOutSec: v,
                                });
                              }}
                              className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 3b. Foot pins & gravity (2-bone Leg IK) */}
          <div className="rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:border-[#3d4347] dark:bg-[#272b2e]">
            <button
              type="button"
              onClick={() => setFootPinsOpen((v) => !v)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium md:min-h-[38px]"
            >
              <div className="flex items-center gap-1.5">
                {footPinsOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                )}
                <span>Foot pins &amp; gravity (IK)</span>
              </div>
              {config.footPins.filter((p) => p.enabled).length > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-[#1c6e69] dark:text-[#52aaa5]">
                  {config.footPins.filter((p) => p.enabled).length} active
                </span>
              )}
            </button>

            {footPinsOpen && (
              <div className="space-y-2.5 border-t border-[#e4e6e2] p-3 dark:border-[#383e42]">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleAddFootPin('left', 'plant')}
                    className="flex min-h-[34px] items-center justify-center gap-1 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:min-h-[28px] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Pin L @ {currentTimeSec.toFixed(1)}s</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddFootPin('right', 'plant')}
                    className="flex min-h-[34px] items-center justify-center gap-1 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:min-h-[28px] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Pin R @ {currentTimeSec.toFixed(1)}s</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddFootPin('both', 'plant')}
                    className="flex min-h-[34px] items-center justify-center gap-1 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:min-h-[28px] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Pin both</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddFootPin('both', 'airborne')}
                    className="flex min-h-[34px] items-center justify-center gap-1 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:min-h-[28px] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Jump arc</span>
                  </button>
                </div>

                {config.footPins.map((pin) => (
                  <div
                    key={pin.id}
                    className="space-y-2 rounded-md border border-[#dcdfda] bg-[#f1f3ef] p-2.5 dark:border-[#3d4347] dark:bg-[#222629]"
                  >
                    <div className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={pin.enabled}
                        aria-label={`Enable ${pin.foot} foot pin`}
                        onChange={(e) =>
                          handleUpdateFootPin(pin.id, { enabled: e.target.checked })
                        }
                        className="h-4 w-4 shrink-0 accent-[#1c6e69] dark:accent-[#52aaa5]"
                      />
                      <select
                        value={pin.foot}
                        aria-label="Foot side"
                        onChange={(e) =>
                          handleUpdateFootPin(pin.id, { foot: e.target.value as FootPinTarget })
                        }
                        className="h-8 min-w-0 flex-1 rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                      >
                        <option value="left">Left foot</option>
                        <option value="right">Right foot</option>
                        <option value="both">Both feet</option>
                      </select>
                      <select
                        value={pin.mode}
                        aria-label="Foot pin mode"
                        onChange={(e) =>
                          handleUpdateFootPin(pin.id, { mode: e.target.value as FootPinMode })
                        }
                        className="h-8 min-w-0 flex-1 rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                      >
                        <option value="plant">Plant (IK)</option>
                        <option value="airborne">Gravity arc</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => handleDeleteFootPin(pin.id)}
                        aria-label="Delete foot pin"
                        className="flex h-8 w-8 items-center justify-center rounded text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#a93b32] md:h-7 md:w-7 dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#e3827a]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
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
                          value={pin.startSec}
                          onChange={(e) =>
                            handleUpdateFootPin(pin.id, {
                              startSec: Number(e.target.value) || 0,
                            })
                          }
                          className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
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
                          value={pin.endSec}
                          onChange={(e) =>
                            handleUpdateFootPin(pin.id, {
                              endSec: Number(e.target.value) || 0,
                            })
                          }
                          className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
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
                          value={pin.fadeInSec}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.target.value) || 0);
                            handleUpdateFootPin(pin.id, { fadeInSec: v, fadeOutSec: v });
                          }}
                          className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                        />
                      </label>
                    </div>

                    {pin.mode === 'plant' ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={pin.lockXZ}
                            onChange={(e) =>
                              handleUpdateFootPin(pin.id, { lockXZ: e.target.checked })
                            }
                            className="h-3.5 w-3.5 accent-[#1c6e69] dark:accent-[#52aaa5]"
                          />
                          <span className="text-[#5c625f] dark:text-[#989e9b]">Lock XZ</span>
                        </label>
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={pin.ankleLevel}
                            onChange={(e) =>
                              handleUpdateFootPin(pin.id, { ankleLevel: e.target.checked })
                            }
                            className="h-3.5 w-3.5 accent-[#1c6e69] dark:accent-[#52aaa5]"
                          />
                          <span className="text-[#5c625f] dark:text-[#989e9b]">Level ankle</span>
                        </label>
                        <label className="flex items-center gap-1 font-mono text-[10px] tabular-nums">
                          <span className="font-sans text-[#5c625f] dark:text-[#989e9b]">Y mm</span>
                          <input
                            type="number"
                            min={-200}
                            max={500}
                            step={5}
                            value={pin.floorYMm}
                            onChange={(e) =>
                              handleUpdateFootPin(pin.id, {
                                floorYMm: Number(e.target.value) || 0,
                              })
                            }
                            className="h-6 w-14 rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1 text-[11px] dark:border-[#43494d] dark:bg-[#2c3033]"
                          />
                        </label>
                      </div>
                    ) : (
                      <label className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-[#5c625f] dark:text-[#989e9b]">Gravity (m/s²)</span>
                        <input
                          type="number"
                          min={1}
                          max={25}
                          step={0.1}
                          value={pin.gravityMps2}
                          onChange={(e) =>
                            handleUpdateFootPin(pin.id, {
                              gravityMps2: Number(e.target.value) || 9.81,
                            })
                          }
                          className="h-7 w-20 rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 font-mono text-[11px] tabular-nums dark:border-[#43494d] dark:bg-[#2c3033]"
                        />
                      </label>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 3c. Body-relative Hand Targets (2-bone Arm IK) */}
          <div className="rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:border-[#3d4347] dark:bg-[#272b2e]">
            <button
              type="button"
              onClick={() => setHandTargetsOpen((v) => !v)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium md:min-h-[38px]"
            >
              <div className="flex items-center gap-1.5">
                {handTargetsOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                )}
                <span>Hand targets (IK)</span>
              </div>
              {config.handTargets.filter((t) => t.enabled).length > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-[#1c6e69] dark:text-[#52aaa5]">
                  {config.handTargets.filter((t) => t.enabled).length} active
                </span>
              )}
            </button>

            {handTargetsOpen && (
              <div className="space-y-2.5 border-t border-[#e4e6e2] p-3 dark:border-[#383e42]">
                <div className="grid grid-cols-3 gap-1.5">
                  {HAND_GESTURE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleAddHandTargetTemplate(tpl.id)}
                      title={`Add ${tpl.label} gesture target at ${currentTimeSec.toFixed(2)}s`}
                      className="flex min-h-[34px] items-center justify-center rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[11px] font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:min-h-[28px] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>

                {config.handTargets.map((target) => {
                  const updateOffsetCm = (axis: 0 | 1 | 2, cmVal: number) => {
                    const nextOffset: [number, number, number] = [...target.offsetM];
                    nextOffset[axis] = Math.round(cmVal * 10) / 1000;
                    handleUpdateHandTarget(target.id, { offsetM: nextOffset });
                  };
                  return (
                    <div
                      key={target.id}
                      className="space-y-2 rounded-md border border-[#dcdfda] bg-[#f1f3ef] p-2.5 dark:border-[#3d4347] dark:bg-[#222629]"
                    >
                      <div className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={target.enabled}
                          aria-label={`Enable ${target.hand} hand target`}
                          onChange={(e) =>
                            handleUpdateHandTarget(target.id, { enabled: e.target.checked })
                          }
                          className="h-4 w-4 shrink-0 accent-[#1c6e69] dark:accent-[#52aaa5]"
                        />
                        <select
                          value={target.hand}
                          aria-label="Target hand"
                          onChange={(e) =>
                            handleUpdateHandTarget(target.id, {
                              hand: e.target.value as 'left' | 'right' | 'both',
                            })
                          }
                          className="h-8 min-w-0 flex-1 rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                        >
                          <option value="both">Both hands</option>
                          <option value="left">Left hand</option>
                          <option value="right">Right hand</option>
                        </select>
                        <select
                          value={target.space}
                          aria-label="Target reference frame"
                          onChange={(e) =>
                            handleUpdateHandTarget(target.id, {
                              space: e.target.value as HandTargetSpace,
                            })
                          }
                          className="h-8 min-w-0 flex-1 rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                        >
                          {HAND_TARGET_SPACES.map((sp) => (
                            <option key={sp.id} value={sp.id}>
                              {sp.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => handleDeleteHandTarget(target.id)}
                          aria-label="Delete hand target"
                          className="flex h-8 w-8 items-center justify-center rounded text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#a93b32] md:h-7 md:w-7 dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#e3827a]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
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
                            value={target.startSec}
                            onChange={(e) =>
                              handleUpdateHandTarget(target.id, {
                                startSec: Number(e.target.value) || 0,
                              })
                            }
                            className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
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
                            value={target.endSec}
                            onChange={(e) =>
                              handleUpdateHandTarget(target.id, {
                                endSec: Number(e.target.value) || 0,
                              })
                            }
                            className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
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
                            step={0.05}
                            value={target.fadeInSec}
                            onChange={(e) => {
                              const v = Math.max(0, Number(e.target.value) || 0);
                              handleUpdateHandTarget(target.id, { fadeInSec: v, fadeOutSec: v });
                            }}
                            className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                          />
                        </label>
                      </div>

                      <div
                        className={`grid gap-1.5 font-mono text-[11px] tabular-nums ${
                          target.hand === 'both' ? 'grid-cols-4' : 'grid-cols-3'
                        }`}
                      >
                        {(['R cm', 'U cm', 'F cm'] as const).map((label, axisIdx) => (
                          <label key={label} className="space-y-0.5">
                            <span className="font-sans text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                              {label}
                            </span>
                            <input
                              type="number"
                              min={-120}
                              max={120}
                              step={1}
                              value={Math.round(target.offsetM[axisIdx] * 100)}
                              onChange={(e) =>
                                updateOffsetCm(axisIdx as 0 | 1 | 2, Number(e.target.value) || 0)
                              }
                              className="h-7 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1 text-[11px] dark:border-[#43494d] dark:bg-[#2c3033]"
                            />
                          </label>
                        ))}
                        {target.hand === 'both' && (
                          <label className="space-y-0.5">
                            <span className="font-sans text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                              Gap cm
                            </span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={1}
                              value={Math.round(target.spreadM * 100)}
                              onChange={(e) =>
                                handleUpdateHandTarget(target.id, {
                                  spreadM: Math.max(0, Number(e.target.value) || 0) / 100,
                                })
                              }
                              className="h-7 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1 text-[11px] dark:border-[#43494d] dark:bg-[#2c3033]"
                            />
                          </label>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                            Palm
                          </span>
                          <select
                            value={target.palmMode}
                            aria-label="Palm orientation"
                            onChange={(e) =>
                              handleUpdateHandTarget(target.id, {
                                palmMode: e.target.value as HandPalmMode,
                              })
                            }
                            className="h-7 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] dark:border-[#43494d] dark:bg-[#2c3033]"
                          >
                            {HAND_PALM_MODES.map((pm) => (
                              <option key={pm.id} value={pm.id}>
                                {pm.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                            Fingers
                          </span>
                          <select
                            value={target.handPreset ?? '__none__'}
                            aria-label="Target finger preset"
                            onChange={(e) =>
                              handleUpdateHandTarget(target.id, {
                                handPreset:
                                  e.target.value === '__none__'
                                    ? undefined
                                    : (e.target.value as ActiveHandPresetId),
                              })
                            }
                            className="h-7 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] dark:border-[#43494d] dark:bg-[#2c3033]"
                          >
                            <option value="__none__">Keep clip</option>
                            {ACTIVE_HAND_PRESETS.map((preset) => (
                              <option key={preset} value={preset}>
                                {HAND_PRESET_LABELS[preset]}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                          Elbow
                        </span>
                        <input
                          type="range"
                          min={-90}
                          max={90}
                          step={5}
                          value={target.elbowSwivelDeg}
                          aria-label="Elbow swivel degrees"
                          onChange={(e) =>
                            handleUpdateHandTarget(target.id, {
                              elbowSwivelDeg: Number(e.target.value),
                            })
                          }
                          className="h-5 flex-1 accent-[#1c6e69] dark:accent-[#52aaa5]"
                        />
                        <span className="w-10 text-right font-mono text-[10px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                          {fmtSignedDeg(target.elbowSwivelDeg)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3c. Stamped Pose Keyframes (Freeze -> Sculpt -> Stamp) */}
          <div className="rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:border-[#3d4347] dark:bg-[#272b2e]">
            <button
              type="button"
              onClick={() => setPoseKeyframesOpen((v) => !v)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium md:min-h-[38px]"
            >
              <div className="flex items-center gap-1.5">
                {poseKeyframesOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                )}
                <span>Pose keyframes</span>
              </div>
              {config.poseKeyframes.length > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-[#1c6e69] dark:text-[#52aaa5]">
                  {config.poseKeyframes.filter((k) => k.enabled).length}/{config.poseKeyframes.length}
                </span>
              )}
            </button>

            {poseKeyframesOpen && (
              <div className="space-y-2.5 border-t border-[#e4e6e2] p-3 dark:border-[#383e42]">
                {onOpenSculptAt && hasActiveModel && (
                  <button
                    type="button"
                    onClick={() => onOpenSculptAt(summary.clipId, currentTimeSec, 'armsAndHands')}
                    className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-2.5 text-xs font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:min-h-[32px] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Freeze & sculpt at {currentTimeSec.toFixed(2)}s</span>
                  </button>
                )}

                {config.poseKeyframes.map((kf: PoseKeyframe) => {
                  const boneCount = Object.keys(kf.bones).length;
                  const midSec = Number(((kf.startSec + kf.endSec) / 2).toFixed(2));
                  const updateKf = (patch: Partial<PoseKeyframe>) => {
                    const next = config.poseKeyframes.map((item) =>
                      item.id === kf.id ? { ...item, ...patch } : item,
                    );
                    onUpdateConfig(summary.clipId, { poseKeyframes: next, bypassRaw: false });
                  };
                  const deleteKf = () => {
                    const next = config.poseKeyframes.filter((item) => item.id !== kf.id);
                    onUpdateConfig(summary.clipId, { poseKeyframes: next });
                  };
                  return (
                    <div
                      key={kf.id}
                      className="space-y-2 rounded-md border border-[#dcdfda] bg-[#f1f3ef] p-2.5 dark:border-[#3d4347] dark:bg-[#222629]"
                    >
                      <div className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={kf.enabled}
                          aria-label={`Enable ${kf.label ?? kf.id}`}
                          onChange={(e) => updateKf({ enabled: e.target.checked })}
                          className="h-4 w-4 shrink-0 accent-[#1c6e69] dark:accent-[#52aaa5]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium">
                            {kf.label ?? kf.id}
                          </div>
                          <div className="font-mono text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                            {kf.mask} · {boneCount} bones
                          </div>
                        </div>
                        {onOpenSculptAt && hasActiveModel && (
                          <button
                            type="button"
                            onClick={() => onOpenSculptAt(summary.clipId, midSec, kf.mask)}
                            className="h-7 rounded border border-[#cfd3cd] bg-[#f7f8f6] px-2 text-[10px] font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
                          >
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={deleteKf}
                          aria-label="Delete pose keyframe"
                          title="Delete pose keyframe"
                          className="flex h-8 w-8 items-center justify-center rounded text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#a93b32] md:h-7 md:w-7 dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#e3827a]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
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
                            value={kf.startSec}
                            onChange={(e) => updateKf({ startSec: Number(e.target.value) || 0 })}
                            className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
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
                            value={kf.endSec}
                            onChange={(e) => updateKf({ endSec: Number(e.target.value) || 0 })}
                            className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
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
                            value={kf.fadeInSec}
                            onChange={(e) => {
                              const v = Math.max(0, Number(e.target.value) || 0);
                              updateKf({ fadeInSec: v, fadeOutSec: v });
                            }}
                            className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 4. Time-windowed pose tweaks */}
          <div className="rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:border-[#3d4347] dark:bg-[#272b2e]">
            <button
              type="button"
              onClick={() => setTweaksOpen((v) => !v)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium md:min-h-[38px]"
            >
              <div className="flex items-center gap-1.5">
                {tweaksOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                )}
                <span>Pose tweaks</span>
              </div>
              {config.poseTweaks.length > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-[#1c6e69] dark:text-[#52aaa5]">
                  {config.poseTweaks.filter((t) => t.enabled).length}/{config.poseTweaks.length}
                </span>
              )}
            </button>

            {tweaksOpen && (
              <div className="space-y-2.5 border-t border-[#e4e6e2] p-3 dark:border-[#383e42]">
                <button
                  type="button"
                  onClick={handleAddPoseTweak}
                  className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-2.5 text-xs font-medium text-[#1c1f1e] hover:bg-[#e7e9e5] md:min-h-[32px] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add at {currentTimeSec.toFixed(2)}s</span>
                </button>

                {config.poseTweaks.map((tw) => (
                  <div
                    key={tw.id}
                    className="space-y-2 rounded-md border border-[#dcdfda] bg-[#f1f3ef] p-2.5 dark:border-[#3d4347] dark:bg-[#222629]"
                  >
                    <div className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={tw.enabled}
                        aria-label={`Enable ${tw.bone} tweak`}
                        onChange={(e) => handleUpdatePoseTweak(tw.id, { enabled: e.target.checked })}
                        className="h-4 w-4 shrink-0 accent-[#1c6e69] dark:accent-[#52aaa5]"
                      />
                      <select
                        value={tw.bone}
                        aria-label="Bone"
                        onChange={(e) =>
                          handleUpdatePoseTweak(tw.id, { bone: e.target.value as VrmHumanBoneName })
                        }
                        className="h-8 min-w-0 flex-1 rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 font-mono text-[11px] text-[#1c1f1e] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb]"
                      >
                        {summary.availableVrmBones.map((bone) => (
                          <option key={bone} value={bone}>
                            {bone}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdatePoseTweak(tw.id, {
                            space: tw.space === 'local' ? 'parent' : 'local',
                          })
                        }
                        title="Toggle local / parent space"
                        className="h-8 rounded border border-[#d4d7d1] bg-[#f7f8f6] px-2 font-mono text-[10px] text-[#5c625f] hover:text-[#1c1f1e] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#989e9b] dark:hover:text-[#ecefeb]"
                      >
                        {tw.space}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePoseTweak(tw.id)}
                        aria-label="Delete tweak"
                        title="Delete tweak"
                        className="flex h-8 w-8 items-center justify-center rounded text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#a93b32] md:h-7 md:w-7 dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#e3827a]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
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
                          value={tw.startSec}
                          onChange={(e) =>
                            handleUpdatePoseTweak(tw.id, { startSec: Number(e.target.value) || 0 })
                          }
                          className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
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
                          value={tw.endSec}
                          onChange={(e) =>
                            handleUpdatePoseTweak(tw.id, { endSec: Number(e.target.value) || 0 })
                          }
                          className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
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
                          step={0.05}
                          value={tw.fadeInSec}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.target.value) || 0);
                            handleUpdatePoseTweak(tw.id, { fadeInSec: v, fadeOutSec: v });
                          }}
                          className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-1.5 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#2c3033]"
                        />
                      </label>
                    </div>

                    {(['X', 'Y', 'Z'] as const).map((axis, idx) => {
                      const deg = tw.rotationDeg[idx];
                      return (
                        <div key={axis} className="flex items-center gap-2">
                          <span className="w-4 font-mono text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                            {axis}
                          </span>
                          <input
                            type="range"
                            min={-180}
                            max={180}
                            step={1}
                            value={deg}
                            aria-label={`${tw.bone} ${axis} degrees`}
                            onChange={(e) => {
                              const nextRot: [number, number, number] = [...tw.rotationDeg];
                              nextRot[idx] = Number(e.target.value);
                              handleUpdatePoseTweak(tw.id, { rotationDeg: nextRot });
                            }}
                            className="h-5 flex-1 accent-[#1c6e69] dark:accent-[#52aaa5]"
                          />
                          <span
                            className={`w-10 text-right font-mono text-[11px] tabular-nums ${
                              Math.abs(deg) > 0.1
                                ? 'text-[#1c6e69] dark:text-[#52aaa5]'
                                : 'text-[#5c625f] dark:text-[#989e9b]'
                            }`}
                          >
                            {deg > 0 ? `+${deg}°` : `${deg}°`}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 5. Trim, loop seam & keyframe optimization */}
          <div className="rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:border-[#3d4347] dark:bg-[#272b2e]">
            <button
              type="button"
              onClick={() => setCleanupOpen((v) => !v)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium md:min-h-[38px]"
            >
              <div className="flex items-center gap-1.5">
                {cleanupOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                )}
                <span>Trim, loop &amp; optimize</span>
              </div>
              {applied &&
                (applied.trimmed ||
                  applied.loopBlendSec > 0 ||
                  applied.compression.decimated) && (
                  <span className="font-mono text-[11px] tabular-nums text-[#1c6e69] dark:text-[#52aaa5]">
                    {applied.compression.decimated
                      ? `-${applied.compression.reductionPercent}%`
                      : applied.loopBlendSec > 0
                        ? `loop ${applied.loopBlendSec.toFixed(2)}s`
                        : `${applied.duration.toFixed(2)}s`}
                  </span>
                )}
            </button>

            {cleanupOpen && (
              <div className="space-y-3 border-t border-[#e4e6e2] p-3 dark:border-[#383e42]">
                <div className="grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums">
                  <label className="space-y-1">
                    <span className="font-sans text-[11px] text-[#5c625f] dark:text-[#989e9b]">
                      Trim start (s)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={sourceDuration}
                      step={0.05}
                      value={config.cleanup.trimStartSec}
                      onChange={(e) =>
                        handleCleanupChange({
                          trimStartSec: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-2 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#222629]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-sans text-[11px] text-[#5c625f] dark:text-[#989e9b]">
                      Trim end (s)
                    </span>
                    <input
                      type="number"
                      min={0.05}
                      max={sourceDuration}
                      step={0.05}
                      placeholder={sourceDuration.toFixed(2)}
                      value={config.cleanup.trimEndSec ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        handleCleanupChange({
                          trimEndSec: raw === '' ? null : Number(raw),
                        });
                      }}
                      className="h-8 w-full rounded border border-[#d4d7d1] bg-[#f7f8f6] px-2 text-[11px] md:h-7 dark:border-[#43494d] dark:bg-[#222629]"
                    />
                  </label>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#5c625f] dark:text-[#989e9b]">Loop blend</span>
                    <span className="font-mono tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                      {config.cleanup.loopBlendSec.toFixed(2)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.min(1.5, Math.max(0.2, clipDuration * 0.45))}
                    step={0.05}
                    value={config.cleanup.loopBlendSec}
                    aria-label="Loop blend"
                    onChange={(e) =>
                      handleCleanupChange({ loopBlendSec: Number(e.target.value) })
                    }
                    className="h-6 w-full accent-[#1c6e69] dark:accent-[#52aaa5]"
                  />
                </div>

                <label className="flex min-h-[36px] cursor-pointer items-center justify-between gap-2">
                  <span className="text-xs font-medium">Optimize keyframes</span>
                  <input
                    type="checkbox"
                    checked={config.cleanup.decimateEnabled}
                    onChange={(e) =>
                      handleCleanupChange({ decimateEnabled: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#1c6e69] dark:accent-[#52aaa5]"
                  />
                </label>

                {config.cleanup.decimateEnabled && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#5c625f] dark:text-[#989e9b]">Angle tolerance</span>
                      <span className="font-mono tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                        {config.cleanup.decimateRotationDeg.toFixed(2)}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={2.0}
                      step={0.05}
                      value={config.cleanup.decimateRotationDeg}
                      aria-label="Angle tolerance"
                      onChange={(e) =>
                        handleCleanupChange({ decimateRotationDeg: Number(e.target.value) })
                      }
                      className="h-6 w-full accent-[#1c6e69] dark:accent-[#52aaa5]"
                    />
                    {applied && (
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                        <span>Keyframes</span>
                        <span className="text-[#1c6e69] dark:text-[#52aaa5]">
                          {applied.compression.rawKeyframes} →{' '}
                          {applied.compression.optimizedKeyframes} (-
                          {applied.compression.reductionPercent}%)
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 6. Limb roll offsets */}
          <div className="rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:border-[#3d4347] dark:bg-[#272b2e]">
            <button
              type="button"
              onClick={() => setRollOpen((v) => !v)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium md:min-h-[38px]"
            >
              <div className="flex items-center gap-1.5">
                {rollOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#5c625f] dark:text-[#989e9b]" />
                )}
                <span>Limb roll</span>
              </div>
              {activeRollCount > 0 && (
                <span className="font-mono text-[11px] text-[#1c6e69] dark:text-[#52aaa5]">
                  {activeRollCount} adjusted
                </span>
              )}
            </button>

            {rollOpen && (
              <div className="space-y-2.5 border-t border-[#e4e6e2] px-3 py-2.5 dark:border-[#383e42]">
                {LIMB_ROLL_BONE_KEYS.map((boneKey) => {
                  const deg = config.limbRollOffsetsDeg[boneKey] ?? 0;
                  return (
                    <div key={boneKey} className="space-y-0.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#5c625f] dark:text-[#989e9b]">
                          {LIMB_ROLL_LABELS[boneKey]}
                        </span>
                        <span
                          className={`font-mono tabular-nums ${
                            Math.abs(deg) > 0.1
                              ? 'text-[#1c6e69] dark:text-[#52aaa5]'
                              : 'text-[#5c625f] dark:text-[#989e9b]'
                          }`}
                        >
                          {deg > 0 ? `+${deg}°` : `${deg}°`}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-90}
                        max={90}
                        step={1}
                        value={deg}
                        aria-label={LIMB_ROLL_LABELS[boneKey]}
                        onChange={(e) =>
                          onUpdateConfig(summary.clipId, {
                            limbRollOffsetsDeg: { [boneKey]: Number(e.target.value) },
                          })
                        }
                        className="h-6 w-full accent-[#1c6e69] dark:accent-[#52aaa5]"
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 7. Bone mapping audit & overrides (only shown for foreign rigs such as FBX) */}
          {!summary.isNativeVrm && (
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
                  <span>Bone mapping</span>
                </div>
                <span className="font-mono text-[11px] tabular-nums text-[#5c625f] dark:text-[#989e9b]">
                  {mappingReport.matchedCount} mapped · {mappingReport.unmappedCount} unmapped
                </span>
              </button>

              {bonesOpen && (
                <div className="space-y-2 border-t border-[#e4e6e2] p-3 dark:border-[#383e42]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex rounded-md border border-[#d4d7d1] bg-[#ebece9] p-0.5 dark:border-[#43494d] dark:bg-[#222629]">
                      {(
                        [
                          { id: 'all', label: `All (${summary.sourceBones.length})` },
                          { id: 'matched', label: `Mapped (${mappingReport.matchedCount})` },
                          { id: 'unmapped', label: `Unmapped (${mappingReport.unmappedCount})` },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setBoneFilter(tab.id)}
                          className={`min-h-[28px] rounded px-2 text-[11px] font-medium transition-colors md:min-h-[24px] ${
                            boneFilter === tab.id
                              ? 'bg-[#f7f8f6] text-[#1c1f1e] shadow-2xs dark:bg-[#353b3f] dark:text-[#ecefeb]'
                              : 'text-[#5c625f] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:text-[#ecefeb]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="bench-scroll max-h-56 divide-y divide-[#e4e6e2] overflow-y-auto rounded border border-[#dcdfda] dark:divide-[#383e42] dark:border-[#3d4347]">
                    {filteredSourceBones.map((sourceName) => {
                      const hit = matchedBySource.get(sourceName);
                      const currentVal = hit ? hit.vrmBone : '__unmapped__';
                      return (
                        <div
                          key={sourceName}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                        >
                          <span
                            className="min-w-0 flex-1 truncate font-mono text-[#1c1f1e] dark:text-[#ecefeb]"
                            title={sourceName}
                          >
                            {sourceName}
                          </span>
                          <select
                            value={currentVal}
                            aria-label={`Map ${sourceName}`}
                            onChange={(e) => handleBoneOverrideChange(sourceName, e.target.value)}
                            className={`h-8 max-w-[148px] rounded border px-1.5 font-mono text-[11px] md:h-7 ${
                              hit?.source === 'override'
                                ? 'border-[#1c6e69] bg-[#eef5f4] text-[#1c6e69] dark:border-[#52aaa5] dark:bg-[#233636] dark:text-[#78c6c2]'
                                : 'border-[#d4d7d1] bg-[#f7f8f6] text-[#1c1f1e] dark:border-[#43494d] dark:bg-[#222629] dark:text-[#ecefeb]'
                            }`}
                          >
                            <option value="__unmapped__">Unmapped</option>
                            {summary.availableVrmBones.map((vrmBone) => (
                              <option key={vrmBone} value={vrmBone}>
                                {vrmBone}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Export footer options */}
          {(activeLayerCount > 0 || hasActiveModel) && (
            <div className="divide-y divide-[#e4e6e2] rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:divide-[#383e42] dark:border-[#3d4347] dark:bg-[#272b2e]">
              {activeLayerCount > 0 && (
                <label className="flex min-h-[40px] cursor-pointer items-center justify-between gap-2 px-3 py-1.5">
                  <span className="text-xs font-medium">
                    Bake {activeLayerCount} active layer{activeLayerCount === 1 ? '' : 's'}
                  </span>
                  <input
                    type="checkbox"
                    checked={exportIncludeLayers}
                    onChange={(e) => setExportIncludeLayers(e.target.checked)}
                    className="h-4 w-4 accent-[#1c6e69] dark:accent-[#52aaa5]"
                  />
                </label>
              )}
              {hasActiveModel && (
                <label className="flex min-h-[40px] cursor-pointer items-center justify-between gap-2 px-3 py-1.5">
                  <span className="text-xs font-medium">Include Look expressions</span>
                  <input
                    type="checkbox"
                    checked={exportIncludeLook}
                    onChange={(e) => setExportIncludeLook(e.target.checked)}
                    className="h-4 w-4 accent-[#1c6e69] dark:accent-[#52aaa5]"
                  />
                </label>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
