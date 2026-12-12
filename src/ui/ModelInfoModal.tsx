import { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import {
  assessModelWeight,
  formatByteSize,
  type LoadedModelInfo,
  type ModelLibraryItem,
  type VrmFileMetadata,
} from '../core';

interface ModelInfoModalProps {
  open: boolean;
  model: LoadedModelInfo | null;
  libraryItem: ModelLibraryItem | null;
  onClose: () => void;
}

interface InfoRow {
  label: string;
  value: string;
  mono?: boolean;
}

function buildMetadataRows(
  meta: VrmFileMetadata | undefined,
  fileName: string,
  sizeBytes: number,
  vrmVersion: '0.x' | '1.0',
  model: LoadedModelInfo | null,
): { general: InfoRow[]; usage: InfoRow[] } {
  const general: InfoRow[] = [
    { label: 'File', value: fileName, mono: true },
    { label: 'Size', value: formatByteSize(sizeBytes), mono: true },
    { label: 'Format', value: `VRM ${meta?.specVersion ?? vrmVersion}`, mono: true },
  ];

  if (model) {
    general.push(
      { label: 'Height', value: `${model.height.toFixed(2)} m`, mono: true },
      { label: 'Triangles', value: model.triangleCount.toLocaleString(), mono: true },
      { label: 'Draw calls', value: String(model.drawCalls), mono: true },
      { label: 'Textures (VRAM)', value: formatByteSize(model.textureMemoryBytes), mono: true },
      { label: 'Materials', value: String(model.materialCount), mono: true },
      { label: 'Bones / Springs', value: `${model.boneCount} / ${model.springBoneCount}`, mono: true },
    );
  }

  if (meta?.version) general.push({ label: 'Version', value: meta.version, mono: true });
  if (meta?.authors && meta.authors.length > 0) {
    general.push({ label: meta.authors.length === 1 ? 'Author' : 'Authors', value: meta.authors.join(', ') });
  }
  if (meta?.copyright) general.push({ label: 'Copyright', value: meta.copyright });
  if (meta?.contact) general.push({ label: 'Contact', value: meta.contact });
  if (meta?.references && meta.references.length > 0) {
    general.push({
      label: meta.references.length === 1 ? 'Reference' : 'References',
      value: meta.references.join('\n'),
    });
  }

  const usage: InfoRow[] = [];
  if (meta?.licenseName) usage.push({ label: 'License', value: meta.licenseName });
  if (meta?.licenseUrl) usage.push({ label: 'License URL', value: meta.licenseUrl, mono: true });
  if (meta?.otherLicenseUrl) usage.push({ label: 'Other license', value: meta.otherLicenseUrl, mono: true });
  if (meta?.otherPermissionUrl) {
    usage.push({ label: 'Permissions URL', value: meta.otherPermissionUrl, mono: true });
  }
  if (meta?.avatarPermission) usage.push({ label: 'Avatar use', value: meta.avatarPermission });
  if (meta?.commercialUsage) usage.push({ label: 'Commercial use', value: meta.commercialUsage });
  if (meta?.violentUsage) usage.push({ label: 'Violent use', value: meta.violentUsage });
  if (meta?.sexualUsage) usage.push({ label: 'Sexual use', value: meta.sexualUsage });
  if (meta?.politicalOrReligiousUsage) {
    usage.push({ label: 'Political / religious', value: meta.politicalOrReligiousUsage });
  }
  if (meta?.antisocialOrHateUsage) {
    usage.push({ label: 'Antisocial / hate', value: meta.antisocialOrHateUsage });
  }
  if (meta?.creditNotation) usage.push({ label: 'Credit', value: meta.creditNotation });
  if (meta?.redistribution) usage.push({ label: 'Redistribution', value: meta.redistribution });
  if (meta?.modification) usage.push({ label: 'Modification', value: meta.modification });
  if (meta?.thirdPartyLicenses) {
    usage.push({ label: 'Third-party licenses', value: meta.thirdPartyLicenses });
  }

  return { general, usage };
}

export function ModelInfoModal({ open, model, libraryItem, onClose }: ModelInfoModalProps) {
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

  if (!open) return null;

  const title = model?.title ?? libraryItem?.name ?? 'Model information';
  const fileName = model?.fileName ?? libraryItem?.fileName ?? '';
  const sizeBytes = model?.sizeBytes ?? libraryItem?.sizeBytes ?? 0;
  const vrmVersion = model?.vrmVersion ?? libraryItem?.vrmVersion ?? '1.0';
  const meta = model?.meta ?? libraryItem?.meta;

  const { general, usage } = buildMetadataRows(meta, fileName, sizeBytes, vrmVersion, model);
  const weightWarning = assessModelWeight(model ?? { sizeBytes });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Model information"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-3 sm:items-center sm:p-4"
    >
      <div className="w-full max-w-[440px] rounded-lg border border-[#cfd3cd] bg-[#f7f8f6] text-[#1c1f1e] dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb]">
        <div className="flex items-center justify-between gap-3 border-b border-[#dcdfda] px-4 py-3 dark:border-[#3d4347]">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="-mr-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] md:h-8 md:w-8 dark:text-[#989e9b] dark:hover:bg-[#363c40] dark:hover:text-[#ecefeb]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="bench-scroll max-h-[72dvh] space-y-4 overflow-y-auto p-4">
          {weightWarning && (
            <div
              role="status"
              className={`rounded-md border p-3 text-xs ${
                weightWarning.severity === 'red'
                  ? 'border-[#c95248] bg-[#f8e6e4] text-[#8d241d] dark:border-[#b94b43] dark:bg-[#3d2322] dark:text-[#f5a49d]'
                  : 'border-[#c99b44] bg-[#f8f1e0] text-[#78510f] dark:border-[#9e772f] dark:bg-[#352d1d] dark:text-[#ebd08a]'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{weightWarning.headline}</span>
              </div>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px]">
                {weightWarning.reasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          <section className="space-y-1.5">
            <h3 className="text-[11px] font-semibold text-[#5c625f] dark:text-[#989e9b]">
              Details
            </h3>
            <dl className="divide-y divide-[#e4e6e2] rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:divide-[#383e42] dark:border-[#3d4347] dark:bg-[#272b2e]">
              {general.map((row) => (
                <div
                  key={row.label}
                  className="flex flex-col gap-0.5 px-3 py-2 text-xs sm:flex-row sm:items-start sm:justify-between sm:gap-4"
                >
                  <dt className="shrink-0 text-[#5c625f] dark:text-[#989e9b]">{row.label}</dt>
                  <dd
                    className={`min-w-0 break-words whitespace-pre-wrap text-[#1c1f1e] sm:text-right dark:text-[#ecefeb] ${
                      row.mono ? 'font-mono text-[11px]' : ''
                    }`}
                  >
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {usage.length > 0 && (
            <section className="space-y-1.5">
              <h3 className="text-[11px] font-semibold text-[#5c625f] dark:text-[#989e9b]">
                License & usage
              </h3>
              <dl className="divide-y divide-[#e4e6e2] rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:divide-[#383e42] dark:border-[#3d4347] dark:bg-[#272b2e]">
                {usage.map((row) => (
                  <div
                    key={row.label}
                    className="flex flex-col gap-0.5 px-3 py-2 text-xs sm:flex-row sm:items-start sm:justify-between sm:gap-4"
                  >
                    <dt className="shrink-0 text-[#5c625f] dark:text-[#989e9b]">{row.label}</dt>
                    <dd
                      className={`min-w-0 break-words whitespace-pre-wrap text-[#1c1f1e] sm:text-right dark:text-[#ecefeb] ${
                        row.mono ? 'font-mono text-[11px]' : ''
                      }`}
                    >
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
