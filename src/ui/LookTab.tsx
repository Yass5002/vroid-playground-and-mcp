import { type ChangeEvent, type FormEvent, type MouseEvent, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import {
  serializePresetForExport,
  useBenchStore,
  type LookParameterDescriptor,
  type LookParameterSection,
  type ParameterPresetRecord,
} from '../core';
import { ContextMenu, type ContextMenuItem, type ContextMenuState } from './ContextMenu';

export interface LookTabProps {
  onSetParameters: (values: Record<string, number | boolean>) => void;
  onResetParameters: (options?: { section?: LookParameterSection; ids?: string[] }) => void;
  onSavePreset: (name: string) => void;
  onApplyPreset: (presetId: string) => void;
  onRenamePreset: (presetId: string, name: string) => void;
  onDeletePreset: (presetId: string) => void;
  onImportPreset: (preset: {
    format?: 'vrm-playground-preset';
    version?: string;
    name: string;
    values: Record<string, number | boolean>;
  }) => void;
}

const SECTION_LABELS: Record<LookParameterSection, string> = {
  expressions: 'Expressions',
  springBones: 'Spring bones',
  lookAt: 'Look-at',
  materials: 'Materials',
  lighting: 'Lighting',
};

function formatParamValue(desc: LookParameterDescriptor, rawValue?: number | boolean): string {
  const val = rawValue !== undefined ? rawValue : desc.value;
  if (typeof val === 'boolean') return val ? 'On' : 'Off';
  const step = desc.step ?? 0.01;
  const decimals = step >= 1 ? 0 : step >= 0.05 ? 2 : step >= 0.01 ? 2 : 3;
  const formatted = Number(val).toFixed(decimals);
  return desc.unit ? `${formatted}${desc.unit}` : formatted;
}

function downloadPresetJson(preset: ParameterPresetRecord): void {
  const payload = serializePresetForExport(preset);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const safeName =
    preset.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'preset';
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeName}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

interface DenseExpressionRowProps {
  desc: LookParameterDescriptor;
  onChange: (value: number) => void;
  onReset: () => void;
}

function DenseExpressionRow({ desc, onChange, onReset }: DenseExpressionRowProps) {
  const min = desc.min ?? 0;
  const max = desc.max ?? 1;
  const step = desc.step ?? 0.01;
  const numVal = typeof desc.value === 'number' ? desc.value : Number(desc.value) || 0;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const commitDraft = (raw: string) => {
    const parsed = Number.parseFloat(raw);
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(max, Math.max(min, parsed));
      onChange(Number(clamped.toFixed(3)));
    }
    setEditing(false);
  };

  return (
    <div
      className={`flex min-h-[38px] items-center gap-2 rounded-md border bg-[#f7f8f6] px-2.5 py-1 md:min-h-[32px] dark:bg-[#2c3033] ${
        desc.changed
          ? 'border-[#196661]/60 dark:border-[#5cc2bc]/60'
          : 'border-[#cfd3cd] dark:border-[#495055]'
      }`}
    >
      <span
        title={desc.label}
        className="w-[74px] shrink-0 truncate text-xs text-[#1c1f1e] dark:text-[#ecefeb]"
      >
        {desc.label}
      </span>
      <input
        type="range"
        aria-label={desc.label}
        min={min}
        max={max}
        step={step}
        value={numVal}
        onChange={(e) => onChange(Number(e.target.value))}
        className="bench-range bench-range-dense min-w-0 flex-1 cursor-pointer"
      />
      <input
        type="text"
        inputMode="decimal"
        aria-label={`${desc.label} value`}
        value={editing ? draft : numVal.toFixed(2)}
        onFocus={(e) => {
          setEditing(true);
          setDraft(numVal.toFixed(2));
          e.currentTarget.select();
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commitDraft(draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitDraft(draft);
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setEditing(false);
            e.currentTarget.blur();
          }
        }}
        className={`h-6 w-[46px] shrink-0 rounded border px-1 text-right font-mono text-[11px] tabular-nums focus:border-[#196661] focus:outline-none dark:focus:border-[#5cc2bc] ${
          desc.changed
            ? 'border-[#196661]/55 bg-white font-medium text-[#196661] dark:border-[#5cc2bc]/55 dark:bg-[#232629] dark:text-[#6fd1cb]'
            : 'border-[#d4d7d1] bg-white text-[#464c49] dark:border-[#43494d] dark:bg-[#232629] dark:text-[#b4bcba]'
        }`}
      />
      <button
        type="button"
        disabled={!desc.changed}
        tabIndex={desc.changed ? 0 : -1}
        onClick={onReset}
        aria-label={`Reset ${desc.label}`}
        title={`Reset ${desc.label}`}
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#464c49] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] dark:text-[#b4bcba] dark:hover:bg-[#363c40] dark:hover:text-[#ecefeb] ${
          desc.changed ? '' : 'pointer-events-none invisible'
        }`}
      >
        <RotateCcw className="h-3 w-3" />
      </button>
    </div>
  );
}

export function LookTab({
  onSetParameters,
  onResetParameters,
  onSavePreset,
  onApplyPreset,
  onRenamePreset,
  onDeletePreset,
  onImportPreset,
}: LookTabProps) {
  const look = useBenchStore((s) => s.look);
  const presets = useBenchStore((s) => s.presets);
  const lookNotice = useBenchStore((s) => s.lookNotice);
  const setLookNotice = useBenchStore((s) => s.setLookNotice);

  const importInputRef = useRef<HTMLInputElement>(null);

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    presets: false,
    expressions: true,
    springBones: false,
    lookAt: false,
    materials: false,
  });

  const [selectedMaterialGroup, setSelectedMaterialGroup] = useState<string>('__all__');
  const [savingPreset, setSavingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [presetMenu, setPresetMenu] = useState<ContextMenuState | null>(null);

  const solidPrimaryBtn =
    'bg-[#196661] text-white font-semibold hover:bg-[#145450] active:bg-[#104441] dark:bg-[#5cc2bc] dark:text-[#0b1313] dark:hover:bg-[#70d1cb]';
  const solidSecondaryBtn =
    'border border-[#cfd3cd] bg-[#f7f8f6] text-[#1c1f1e] hover:bg-[#e7e9e5] active:bg-[#dcdfda] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:hover:bg-[#363c40] dark:active:bg-[#3f454a]';
  const solidMutedBtn =
    'border border-[#cfd3cd] bg-[#f7f8f6] text-[#464c49] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#b8c1bf] dark:hover:bg-[#363c40] dark:hover:text-[#ecefeb]';

  const paramsBySection = useMemo(() => {
    const map = new Map<LookParameterSection, LookParameterDescriptor[]>();
    for (const param of look.parameters) {
      const list = map.get(param.section);
      if (list) list.push(param);
      else map.set(param.section, [param]);
    }
    return map;
  }, [look.parameters]);

  const springGroups = useMemo(() => {
    const list = paramsBySection.get('springBones') ?? [];
    const groups: Array<{ key: string; label: string; params: LookParameterDescriptor[]; changed: boolean }> = [];
    const idxMap = new Map<string, number>();
    for (const p of list) {
      const key = p.group ?? 'spring';
      let idx = idxMap.get(key);
      if (idx === undefined) {
        idx = groups.length;
        idxMap.set(key, idx);
        groups.push({ key, label: p.groupLabel ?? key, params: [], changed: false });
      }
      groups[idx].params.push(p);
      if (p.changed) groups[idx].changed = true;
    }
    return groups;
  }, [paramsBySection]);

  const materialGroups = useMemo(() => {
    const list = paramsBySection.get('materials') ?? [];
    const groups: Array<{ key: string; label: string; params: LookParameterDescriptor[]; changed: boolean }> = [];
    const idxMap = new Map<string, number>();
    for (const p of list) {
      const key = p.group ?? 'material';
      let idx = idxMap.get(key);
      if (idx === undefined) {
        idx = groups.length;
        idxMap.set(key, idx);
        groups.push({ key, label: p.groupLabel ?? key, params: [], changed: false });
      }
      groups[idx].params.push(p);
      if (p.changed) groups[idx].changed = true;
    }
    return groups;
  }, [paramsBySection]);

  // Keep selected material valid when switching models
  const effectiveMaterialGroup =
    selectedMaterialGroup === '__all__' || materialGroups.some((g) => g.key === selectedMaterialGroup)
      ? selectedMaterialGroup
      : '__all__';

  // Aggregate unique property types across all materials when "All materials" is selected
  const allMaterialPropertyRows = useMemo(() => {
    const list = paramsBySection.get('materials') ?? [];
    const byProp = new Map<
      string,
      {
        propKey: string;
        label: string;
        params: LookParameterDescriptor[];
        min: number;
        max: number;
        step: number;
        avgValue: number;
        changed: boolean;
      }
    >();

    for (const p of list) {
      const dotIdx = p.id.lastIndexOf('.');
      const propKey = dotIdx >= 0 ? p.id.slice(dotIdx + 1) : p.id;
      const existing = byProp.get(propKey);
      if (!existing) {
        byProp.set(propKey, {
          propKey,
          label: p.label,
          params: [p],
          min: p.min ?? 0,
          max: p.max ?? 1,
          step: p.step ?? 0.01,
          avgValue: Number(p.value),
          changed: p.changed,
        });
      } else {
        existing.params.push(p);
        existing.min = Math.max(existing.min, p.min ?? 0);
        existing.max = Math.min(existing.max, p.max ?? 1);
        existing.changed = existing.changed || p.changed;
      }
    }

    for (const row of byProp.values()) {
      const sum = row.params.reduce((acc, p) => acc + Number(p.value), 0);
      row.avgValue = sum / Math.max(row.params.length, 1);
    }

    return Array.from(byProp.values());
  }, [paramsBySection]);

  const toggleSection = (key: string) => {
    setOpenSections((prev) => {
      const current =
        key === 'lighting' && look.sections.length === 1 && prev.lighting === undefined
          ? true
          : Boolean(prev[key]);
      return { ...prev, [key]: !current };
    });
  };

  // If no model-specific sections exist (no model open), auto-expand Lighting so the tab is immediately useful
  const isSectionOpen = (section: LookParameterSection): boolean => {
    if (look.sections.length === 1 && section === 'lighting') {
      return openSections.lighting !== false;
    }
    return Boolean(openSections[section]);
  };

  const buildPresetMenuItems = (preset: ParameterPresetRecord): ContextMenuItem[] => [
    {
      id: 'apply',
      label: 'Apply',
      onSelect: () => onApplyPreset(preset.id),
    },
    {
      id: 'export',
      label: 'Export JSON',
      onSelect: () => downloadPresetJson(preset),
    },
    {
      id: 'rename',
      label: 'Rename',
      dividerBefore: true,
      onSelect: () => {
        setEditingPresetId(preset.id);
        setPresetNameDraft(preset.name);
      },
    },
    {
      id: 'delete',
      label: 'Delete',
      danger: true,
      dividerBefore: true,
      onSelect: () => onDeletePreset(preset.id),
    },
  ];

  const openPresetContextMenu = (e: MouseEvent, preset: ParameterPresetRecord) => {
    if (typeof window === 'undefined' || !window.matchMedia('(min-width: 768px)').matches) return;
    e.preventDefault();
    e.stopPropagation();
    setPresetMenu({ x: e.clientX, y: e.clientY, items: buildPresetMenuItems(preset) });
  };

  const handleSavePresetSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    onSavePreset(trimmed);
    setNewPresetName('');
    setSavingPreset(false);
    setOpenSections((prev) => ({ ...prev, presets: true }));
  };

  const handleRenamePresetSubmit = (e: FormEvent, presetId: string) => {
    e.preventDefault();
    const trimmed = presetNameDraft.trim();
    if (trimmed) {
      onRenamePreset(presetId, trimmed);
    }
    setEditingPresetId(null);
  };

  const handleImportFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    try {
      const text = await file.text();
      const raw = JSON.parse(text) as Record<string, unknown>;
      if (!raw || typeof raw !== 'object' || !raw.values || typeof raw.values !== 'object') {
        throw new Error('Not a valid preset file.');
      }
      const name =
        typeof raw.name === 'string' && raw.name.trim().length > 0
          ? raw.name.trim()
          : file.name.replace(/\.json$/i, '');

      const cleanedValues: Record<string, number | boolean> = {};
      for (const [k, v] of Object.entries(raw.values as Record<string, unknown>)) {
        if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') {
          cleanedValues[k] = v;
        }
      }
      if (Object.keys(cleanedValues).length === 0) {
        throw new Error('Preset contains no parameter values.');
      }
      onImportPreset({
        format: 'vrm-playground-preset',
        version: typeof raw.version === 'string' ? raw.version : '1.0',
        name,
        values: cleanedValues,
      });
      setOpenSections((prev) => ({ ...prev, presets: true }));
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Could not read preset JSON.');
    }
  };

  const renderNumberRow = (desc: LookParameterDescriptor) => {
    const numVal = typeof desc.value === 'number' ? desc.value : Number(desc.value) || 0;
    return (
      <div
        key={desc.id}
        className={`space-y-1 rounded-md border bg-[#f7f8f6] px-2.5 py-2 dark:bg-[#2c3033] ${
          desc.changed
            ? 'border-[#1c6e69]/55 dark:border-[#52aaa5]/55'
            : 'border-[#cfd3cd] dark:border-[#495055]'
        }`}
      >
        <div className="flex h-6 items-center justify-between gap-2">
          <span
            title={desc.label}
            className="min-w-0 truncate text-xs text-[#1c1f1e] dark:text-[#ecefeb]"
          >
            {desc.label}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <span
              className={`font-mono text-[11px] tabular-nums ${
                desc.changed
                  ? 'font-medium text-[#1c6e69] dark:text-[#52aaa5]'
                  : 'text-[#5c625f] dark:text-[#989e9b]'
              }`}
            >
              {formatParamValue(desc, numVal)}
            </span>
            <button
              type="button"
              disabled={!desc.changed}
              tabIndex={desc.changed ? 0 : -1}
              onClick={() => onResetParameters({ ids: [desc.id] })}
              aria-label={`Reset ${desc.label}`}
              title={`Reset ${desc.label}`}
              className={`flex h-6 w-6 items-center justify-center rounded text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:bg-[#363c40] dark:hover:text-[#ecefeb] ${
                desc.changed ? '' : 'pointer-events-none invisible'
              }`}
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>
        </div>
        <div className="flex min-h-[36px] items-center md:min-h-[26px]">
          <input
            type="range"
            aria-label={desc.groupLabel ? `${desc.groupLabel} ${desc.label}` : desc.label}
            min={desc.min ?? 0}
            max={desc.max ?? 1}
            step={desc.step ?? 0.01}
            value={numVal}
            onChange={(e) => onSetParameters({ [desc.id]: Number(e.target.value) })}
            className="bench-range w-full cursor-pointer"
          />
        </div>
      </div>
    );
  };

  const renderBooleanRow = (desc: LookParameterDescriptor) => {
    const checked = Boolean(desc.value);
    return (
      <div
        key={desc.id}
        className={`flex min-h-[44px] items-center justify-between gap-3 rounded-md border bg-[#f7f8f6] px-3 py-2 md:min-h-[40px] dark:bg-[#2c3033] ${
          desc.changed
            ? 'border-[#1c6e69]/55 dark:border-[#52aaa5]/55'
            : 'border-[#cfd3cd] dark:border-[#495055]'
        }`}
      >
        <span className="min-w-0 truncate text-xs font-medium text-[#1c1f1e] dark:text-[#ecefeb]">
          {desc.label}
        </span>
        <button
          type="button"
          role="switch"
          aria-label={desc.label}
          aria-checked={checked}
          onClick={() => onSetParameters({ [desc.id]: !checked })}
          className={`flex min-h-[36px] min-w-[64px] items-center justify-center rounded-md border px-3 text-xs font-semibold transition-colors md:min-h-[30px] ${
            checked
              ? 'border-[#196661] bg-[#196661] text-white dark:border-[#5cc2bc] dark:bg-[#5cc2bc] dark:text-[#0b1313]'
              : solidMutedBtn
          }`}
        >
          {checked ? 'On' : 'Off'}
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-2.5 p-3 md:p-4">
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => void handleImportFileChange(e)}
      />

      {/* Fixed-height top bar avoids vertical layout shift when dragging sliders */}

      {lookNotice && (
        <div
          role="status"
          className="flex items-start justify-between gap-2 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-3 py-2 text-xs text-[#464c49] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#b4bcba]"
        >
          <span className="min-w-0 leading-relaxed">{lookNotice}</span>
          <button
            type="button"
            onClick={() => setLookNotice(null)}
            aria-label="Dismiss"
            title="Dismiss"
            className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {importError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-md border border-[#c98983] bg-[#f8efee] p-2.5 text-xs text-[#7c261f] dark:border-[#6e403c] dark:bg-[#332726] dark:text-[#eab0ab]"
        >
          <span>{importError}</span>
          <button
            type="button"
            onClick={() => setImportError(null)}
            aria-label="Dismiss"
            className="-m-1 flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Presets section */}
      <section className="space-y-1.5">
        <div className="sheet-row flex items-center justify-between gap-1.5 rounded-md border border-[#d4d7d1]/90 px-2.5 py-1.5 dark:border-[#3d4347]/90">
          <button
            type="button"
            onClick={() => toggleSection('presets')}
            aria-expanded={Boolean(openSections.presets)}
            className="flex min-h-[36px] min-w-0 shrink-0 items-center gap-1.5 text-left md:min-h-[30px]"
          >
            {openSections.presets ? (
              <ChevronDown className="sheet-muted h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="sheet-muted h-3.5 w-3.5 shrink-0" />
            )}
            <span className="whitespace-nowrap text-xs font-semibold text-[#1c1f1e] dark:text-[#ecefeb]">
              Presets{presets.length > 0 ? ` (${presets.length})` : ''}
            </span>
          </button>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={look.changedCount === 0}
              onClick={() => onResetParameters()}
              aria-label={
                look.changedCount > 0
                  ? `Reset all (${look.changedCount} changed)`
                  : 'All parameters at default'
              }
              title={
                look.changedCount > 0
                  ? `Reset all (${look.changedCount} changed)`
                  : 'All parameters at default'
              }
              className={`flex h-9 items-center justify-center gap-1 rounded-md border px-1.5 text-xs font-medium whitespace-nowrap transition-colors md:h-7 ${
                look.changedCount > 0
                  ? 'border-[#196661]/65 bg-[#f7f8f6] text-[#196661] hover:bg-[#e7e9e5] dark:border-[#5cc2bc]/65 dark:bg-[#2c3033] dark:text-[#6fd1cb] dark:hover:bg-[#363c40]'
                  : 'cursor-not-allowed border-[#cfd3cd] bg-[#f7f8f6] text-[#5c625f] opacity-40 dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#989e9b]'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              {look.changedCount > 0 && (
                <span className="font-mono text-[11px] tabular-nums">{look.changedCount}</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setSavingPreset((v) => !v);
                setOpenSections((prev) => ({ ...prev, presets: true }));
              }}
              aria-label="Save preset"
              title="Save preset"
              className={`flex h-9 items-center gap-1 rounded-md px-2 text-xs font-medium whitespace-nowrap md:h-7 ${solidSecondaryBtn}`}
            >
              <BookmarkPlus className="h-3.5 w-3.5 shrink-0" />
              <span>Save</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const input = importInputRef.current;
                if (!input) return;
                input.value = '';
                input.click();
              }}
              aria-label="Import preset JSON"
              title="Import preset JSON"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md md:h-7 md:w-7 ${solidMutedBtn}`}
            >
              <Upload className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {openSections.presets && (
          <div className="space-y-1.5">
            {savingPreset && (
              <form
                onSubmit={handleSavePresetSubmit}
                className="flex items-center gap-1.5 rounded-md border border-[#cfd3cd] bg-[#f7f8f6] p-2 dark:border-[#495055] dark:bg-[#2c3033]"
              >
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="Preset name"
                  aria-label="Preset name"
                  autoFocus
                  maxLength={160}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setSavingPreset(false);
                      setNewPresetName('');
                    }
                  }}
                  className="min-h-[40px] min-w-0 flex-1 rounded-md border border-[#1c6e69] bg-white px-2.5 text-xs text-[#1c1f1e] focus:outline-none md:min-h-[32px] dark:border-[#52aaa5] dark:bg-[#232629] dark:text-[#ecefeb]"
                />
                <button
                  type="submit"
                  aria-label="Confirm save preset"
                  title="Save"
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md md:h-8 md:w-8 ${solidPrimaryBtn}`}
                >
                  <Check className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSavingPreset(false);
                    setNewPresetName('');
                  }}
                  aria-label="Cancel"
                  title="Cancel"
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md md:h-8 md:w-8 ${solidMutedBtn}`}
                >
                  <X className="h-4 w-4" />
                </button>
              </form>
            )}

            {presets.map((preset) => {
              const isEditing = editingPresetId === preset.id;
              const paramCount = Object.keys(preset.values).length;
              return (
                <div
                  key={preset.id}
                  onContextMenu={(e) => openPresetContextMenu(e, preset)}
                  className="group relative rounded-md border border-[#cfd3cd] bg-[#f7f8f6] p-2 dark:border-[#495055] dark:bg-[#2c3033]"
                >
                  {isEditing ? (
                    <form
                      onSubmit={(e) => handleRenamePresetSubmit(e, preset.id)}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        value={presetNameDraft}
                        onChange={(e) => setPresetNameDraft(e.target.value)}
                        aria-label={`Rename ${preset.name}`}
                        autoFocus
                        maxLength={160}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            setEditingPresetId(null);
                          }
                        }}
                        className="min-h-[40px] min-w-0 flex-1 rounded-md border border-[#1c6e69] bg-white px-2.5 text-xs text-[#1c1f1e] focus:outline-none md:min-h-[32px] dark:border-[#52aaa5] dark:bg-[#232629] dark:text-[#ecefeb]"
                      />
                      <button
                        type="submit"
                        aria-label="Save name"
                        title="Save"
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md md:h-8 md:w-8 ${solidPrimaryBtn}`}
                      >
                        <Check className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingPresetId(null)}
                        aria-label="Cancel"
                        title="Cancel"
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md md:h-8 md:w-8 ${solidMutedBtn}`}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => onApplyPreset(preset.id)}
                        className="flex min-h-[44px] min-w-0 flex-1 flex-col justify-center rounded px-1 text-left hover:text-[#1c6e69] md:min-h-[32px] dark:hover:text-[#52aaa5]"
                      >
                        <span title={preset.name} className="truncate text-xs font-medium">
                          {preset.name}
                        </span>
                        <span className="font-mono text-[10px] text-[#5c625f] tabular-nums dark:text-[#989e9b]">
                          {paramCount} {paramCount === 1 ? 'value' : 'values'}
                        </span>
                      </button>

                      {/* Phone three-dots menu trigger */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          setPresetMenu({
                            x: rect.right - 168,
                            y: rect.bottom + 4,
                            items: buildPresetMenuItems(preset),
                          });
                        }}
                        aria-label={`Actions for ${preset.name}`}
                        title="Actions"
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md transition-colors md:hidden ${solidMutedBtn}`}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>

                      {/* Desktop hover three-dots menu trigger */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          setPresetMenu({
                            x: rect.right - 168,
                            y: rect.bottom + 4,
                            items: buildPresetMenuItems(preset),
                          });
                        }}
                        aria-label={`Actions for ${preset.name}`}
                        title="Actions (or right-click)"
                        className={`absolute top-2 right-2 hidden h-7 w-7 items-center justify-center rounded-md opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 md:flex ${solidMutedBtn}`}
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Dynamic parameter sections — ONLY sections actually present on the open model/scene */}
      {look.sections.map((section) => {
        const sectionParams = paramsBySection.get(section) ?? [];
        if (sectionParams.length === 0) return null;

        const changedInSection = sectionParams.filter((p) => p.changed).length;
        const open = isSectionOpen(section);

        return (
          <section key={section} className="space-y-1.5">
            <div className="sheet-row flex items-center justify-between gap-2 rounded-md border border-[#d4d7d1]/90 px-2.5 py-1.5 dark:border-[#3d4347]/90">
              <button
                type="button"
                onClick={() => toggleSection(section)}
                aria-expanded={open}
                className="flex min-h-[36px] min-w-0 flex-1 items-center gap-1.5 text-left md:min-h-[30px]"
              >
                {open ? (
                  <ChevronDown className="sheet-muted h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="sheet-muted h-3.5 w-3.5 shrink-0" />
                )}
                <span className="truncate text-xs font-semibold text-[#1c1f1e] dark:text-[#ecefeb]">
                  {SECTION_LABELS[section]}
                </span>
                {changedInSection > 0 && (
                  <span className="ml-0.5 flex items-center gap-1 font-mono text-[10px] font-medium tabular-nums text-[#1c6e69] dark:text-[#52aaa5]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#1c6e69] dark:bg-[#52aaa5]" />
                    {changedInSection}
                  </span>
                )}
              </button>

              <button
                type="button"
                disabled={changedInSection === 0}
                tabIndex={changedInSection > 0 ? 0 : -1}
                onClick={() => onResetParameters({ section })}
                aria-label={`Reset all ${SECTION_LABELS[section].toLowerCase()}`}
                title={`Reset all ${SECTION_LABELS[section].toLowerCase()}`}
                className={`flex h-9 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium whitespace-nowrap md:h-7 ${
                  section === 'expressions'
                    ? changedInSection > 0
                      ? 'border border-[#196661]/65 bg-[#f7f8f6] text-[#196661] hover:bg-[#e7e9e5] dark:border-[#5cc2bc]/65 dark:bg-[#2c3033] dark:text-[#6fd1cb] dark:hover:bg-[#363c40]'
                      : 'cursor-not-allowed border border-[#cfd3cd] bg-[#f7f8f6] text-[#5c625f] opacity-45 dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#989e9b]'
                    : `${solidMutedBtn} ${changedInSection > 0 ? '' : 'pointer-events-none invisible'}`
                }`}
              >
                <RotateCcw className="h-3 w-3 shrink-0" />
                <span>{section === 'expressions' ? 'Reset All' : 'Reset'}</span>
              </button>
            </div>

            {open && section === 'expressions' && (
              <div className="space-y-1">
                {sectionParams.map((desc) => (
                  <DenseExpressionRow
                    key={desc.id}
                    desc={desc}
                    onChange={(val) => onSetParameters({ [desc.id]: val })}
                    onReset={() => onResetParameters({ ids: [desc.id] })}
                  />
                ))}
              </div>
            )}

            {open && section === 'springBones' && (
              <div className="space-y-2">
                {springGroups.map((group) => (
                  <div key={group.key} className="space-y-1.5">
                    <div className="sheet-row flex h-8 items-center justify-between gap-2 rounded px-2.5">
                      <span
                        className={`min-w-0 truncate text-[11px] font-medium ${
                          group.changed
                            ? 'text-[#1c6e69] dark:text-[#52aaa5]'
                            : 'text-[#464c49] dark:text-[#b4bcba]'
                        }`}
                      >
                        {group.label}
                      </span>
                      <button
                        type="button"
                        disabled={!group.changed}
                        tabIndex={group.changed ? 0 : -1}
                        onClick={() =>
                          onResetParameters({ ids: group.params.map((p) => p.id) })
                        }
                        aria-label={`Reset ${group.label}`}
                        title={`Reset ${group.label}`}
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#5c625f] hover:bg-black/5 dark:text-[#989e9b] dark:hover:bg-white/10 ${
                          group.changed ? '' : 'pointer-events-none invisible'
                        }`}
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                    </div>
                    {group.params.map((desc) => renderNumberRow(desc))}
                  </div>
                ))}
              </div>
            )}

            {open && section === 'lookAt' && (
              <div className="space-y-1.5">
                {(() => {
                  const enabledParam = sectionParams.find((p) => p.id === 'lookAt.enabled');
                  const targetParams = sectionParams.filter((p) => p.id !== 'lookAt.enabled');
                  const isEnabled = Boolean(enabledParam?.value);
                  return (
                    <>
                      {enabledParam && renderBooleanRow(enabledParam)}
                      {isEnabled && targetParams.map((desc) => renderNumberRow(desc))}
                    </>
                  );
                })()}
              </div>
            )}

            {open && section === 'materials' && (
              <div className="space-y-1.5">
                {materialGroups.length > 1 && (
                  <select
                    aria-label="Material"
                    value={effectiveMaterialGroup}
                    onChange={(e) => setSelectedMaterialGroup(e.target.value)}
                    className="min-h-[44px] w-full rounded-md border border-[#cfd3cd] bg-[#f7f8f6] px-3 text-xs font-medium text-[#1c1f1e] focus:border-[#1c6e69] focus:outline-none md:min-h-[34px] dark:border-[#495055] dark:bg-[#2c3033] dark:text-[#ecefeb] dark:focus:border-[#52aaa5]"
                  >
                    <option value="__all__">All materials ({materialGroups.length})</option>
                    {materialGroups.map((g) => (
                      <option key={g.key} value={g.key}>
                        {g.changed ? `• ${g.label}` : g.label}
                      </option>
                    ))}
                  </select>
                )}

                {effectiveMaterialGroup === '__all__' && materialGroups.length > 1
                  ? allMaterialPropertyRows.map((row) => (
                      <div
                        key={row.propKey}
                        className={`space-y-1 rounded-md border bg-[#f7f8f6] px-2.5 py-2 dark:bg-[#2c3033] ${
                          row.changed
                            ? 'border-[#1c6e69]/55 dark:border-[#52aaa5]/55'
                            : 'border-[#cfd3cd] dark:border-[#495055]'
                        }`}
                      >
                        <div className="flex h-6 items-center justify-between gap-2">
                          <span
                            title={row.label}
                            className="min-w-0 truncate text-xs text-[#1c1f1e] dark:text-[#ecefeb]"
                          >
                            {row.label}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            <span
                              className={`font-mono text-[11px] tabular-nums ${
                                row.changed
                                  ? 'font-medium text-[#1c6e69] dark:text-[#52aaa5]'
                                  : 'text-[#5c625f] dark:text-[#989e9b]'
                              }`}
                            >
                              {formatParamValue(row.params[0], row.avgValue)}
                            </span>
                            <button
                              type="button"
                              disabled={!row.changed}
                              tabIndex={row.changed ? 0 : -1}
                              onClick={() =>
                                onResetParameters({ ids: row.params.map((p) => p.id) })
                              }
                              aria-label={`Reset ${row.label}`}
                              title={`Reset ${row.label}`}
                              className={`flex h-6 w-6 items-center justify-center rounded text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:bg-[#363c40] dark:hover:text-[#ecefeb] ${
                                row.changed ? '' : 'pointer-events-none invisible'
                              }`}
                            >
                              <RotateCcw className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                        <div className="flex min-h-[36px] items-center md:min-h-[26px]">
                          <input
                            type="range"
                            aria-label={`All materials ${row.label}`}
                            min={row.min}
                            max={row.max}
                            step={row.step}
                            value={Math.min(row.max, Math.max(row.min, row.avgValue))}
                            onChange={(e) => {
                              const nextVal = Number(e.target.value);
                              const batch: Record<string, number> = {};
                              for (const p of row.params) {
                                const min = p.min ?? row.min;
                                const max = p.max ?? row.max;
                                batch[p.id] = Math.min(max, Math.max(min, nextVal));
                              }
                              onSetParameters(batch);
                            }}
                            className="bench-range w-full cursor-pointer"
                          />
                        </div>
                      </div>
                    ))
                  : (
                      materialGroups.find((g) => g.key === effectiveMaterialGroup) ??
                      materialGroups[0]
                    )?.params.map((desc) => renderNumberRow(desc))}
              </div>
            )}

            {open && section === 'lighting' && (
              <div className="space-y-1.5">
                {sectionParams.map((desc) => renderNumberRow(desc))}
              </div>
            )}
          </section>
        );
      })}
      <ContextMenu menu={presetMenu} onClose={() => setPresetMenu(null)} />
    </div>
  );
}
