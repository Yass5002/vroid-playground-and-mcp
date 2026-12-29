import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import {
  formatByteSize,
  type LoadedModelInfo,
  type VrmFileMetadata,
} from '../../core';
import { BenchStateService } from '../services/bench-state.service';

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
    general.push({
      label: meta.authors.length === 1 ? 'Author' : 'Authors',
      value: meta.authors.join(', '),
    });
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
  if (meta?.otherPermissionUrl) usage.push({ label: 'Permissions URL', value: meta.otherPermissionUrl, mono: true });
  if (meta?.avatarPermission) usage.push({ label: 'Avatar use', value: meta.avatarPermission });
  if (meta?.commercialUsage) usage.push({ label: 'Commercial use', value: meta.commercialUsage });
  if (meta?.violentUsage) usage.push({ label: 'Violent use', value: meta.violentUsage });
  if (meta?.sexualUsage) usage.push({ label: 'Sexual use', value: meta.sexualUsage });
  if (meta?.politicalOrReligiousUsage) usage.push({ label: 'Political / religious', value: meta.politicalOrReligiousUsage });
  if (meta?.antisocialOrHateUsage) usage.push({ label: 'Antisocial / hate', value: meta.antisocialOrHateUsage });
  if (meta?.creditNotation) usage.push({ label: 'Credit', value: meta.creditNotation });
  if (meta?.redistribution) usage.push({ label: 'Redistribution', value: meta.redistribution });
  if (meta?.modification) usage.push({ label: 'Modification', value: meta.modification });
  if (meta?.thirdPartyLicenses) usage.push({ label: 'Third-party licenses', value: meta.thirdPartyLicenses });

  return { general, usage };
}

@Component({
  selector: 'vrm-model-info-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      max-height: 100%;
      min-height: 0;
    }

    .mi-body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      padding: 16px 20px 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .mi-dl {
      margin: 6px 0 0;
      border-radius: var(--glass-radius-card);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      overflow: hidden;
    }

    .mi-row {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 8px 12px;
      font-size: 12px;
      border-bottom: 1px solid var(--v4-border-subtle);
    }

    .mi-row:last-child {
      border-bottom: none;
    }

    @media (min-width: 640px) {
      .mi-row {
        flex-direction: row;
        align-items: flex-start;
        justify-content: space-between;
        gap: 16px;
      }
    }

    .mi-dt {
      flex-shrink: 0;
      color: var(--v4-text-secondary);
    }

    .mi-dd {
      margin: 0;
      min-width: 0;
      word-break: break-word;
      white-space: pre-wrap;
      color: var(--v4-text-primary);
    }

    @media (min-width: 640px) {
      .mi-dd {
        text-align: right;
      }
    }
  `,
  template: `
    <div class="ais-dlg">
      <div class="ais-dlg__header">
        <h2 class="ais-dlg__title">{{ title() }}</h2>
        <button type="button" class="ais-icon-btn" aria-label="Close" title="Close (Esc)" (click)="close()">
          <span class="material-symbols-outlined icon-md">close</span>
        </button>
      </div>

      <div class="mi-body ais-scroll">
        <section>
          <div class="ais-section-eyebrow">Details</div>
          <dl class="mi-dl">
            @for (row of rows().general; track row.label) {
              <div class="mi-row">
                <dt class="mi-dt">{{ row.label }}</dt>
                <dd class="mi-dd" [class.ais-mono]="row.mono" [style.font-size]="row.mono ? '11px' : null">
                  {{ row.value }}
                </dd>
              </div>
            }
          </dl>
        </section>

        @if (rows().usage.length > 0) {
          <section>
            <div class="ais-section-eyebrow">License &amp; usage</div>
            <dl class="mi-dl">
              @for (row of rows().usage; track row.label) {
                <div class="mi-row">
                  <dt class="mi-dt">{{ row.label }}</dt>
                  <dd class="mi-dd" [class.ais-mono]="row.mono" [style.font-size]="row.mono ? '11px' : null">
                    {{ row.value }}
                  </dd>
                </div>
              }
            </dl>
          </section>
        }
      </div>
    </div>
  `,
})
export class ModelInfoDialogComponent {
  private readonly dialogRef = inject(MatDialogRef<ModelInfoDialogComponent>);
  readonly state = inject(BenchStateService);

  readonly libraryItem = computed(() => {
    const id = this.state.infoModelId();
    if (!id) return null;
    return this.state.models().find((m) => m.id === id) ?? null;
  });

  readonly activeModel = computed(() => {
    const id = this.state.infoModelId();
    const m = this.state.model();
    return id && m?.id === id ? m : null;
  });

  readonly title = computed(
    () => this.activeModel()?.title ?? this.libraryItem()?.name ?? 'Model information',
  );

  readonly rows = computed(() => {
    const m = this.activeModel();
    const lib = this.libraryItem();
    return buildMetadataRows(
      m?.meta ?? lib?.meta,
      m?.fileName ?? lib?.fileName ?? '',
      m?.sizeBytes ?? lib?.sizeBytes ?? 0,
      m?.vrmVersion ?? lib?.vrmVersion ?? '1.0',
      m,
    );
  });

  close(): void {
    this.dialogRef.close();
  }
}
