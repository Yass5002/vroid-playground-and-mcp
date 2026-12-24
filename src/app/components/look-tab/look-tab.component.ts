import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatMenuModule } from '@angular/material/menu';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  serializePresetForExport,
  type LookParameterDescriptor,
  type LookParameterSection,
  type ParameterPresetRecord,
} from '../../../core';
import { BenchStateService } from '../../services/bench-state.service';
import { BenchWorkbenchService } from '../../services/bench-workbench.service';
import { WardrobeSectionComponent } from '../wardrobe-section/wardrobe-section.component';

const SECTION_LABELS: Record<LookParameterSection, string> = {
  wardrobe: 'Wardrobe',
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

@Component({
  selector: 'app-look-tab',
  standalone: true,
  imports: [
    FormsModule,
    MatExpansionModule,
    MatMenuModule,
    MatSlideToggleModule,
    MatTooltipModule,
    WardrobeSectionComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="look-root">
      <input
        #importInput
        type="file"
        accept=".json,application/json"
        class="hidden-input"
        (change)="onImportFileChange($event)"
      />

      @if (state.lookNotice(); as notice) {
        <div role="status" class="ais-notice notice-row">
          <span class="notice-text">{{ notice }}</span>
          <button
            type="button"
            class="ais-icon-btn ais-icon-btn--sm"
            (click)="state.store.setLookNotice(null)"
            aria-label="Dismiss"
            title="Dismiss"
          >
            <span class="material-symbols-outlined icon-sm">close</span>
          </button>
        </div>
      }

      @if (importError(); as err) {
        <div role="alert" class="ais-notice ais-notice--error notice-row">
          <span class="notice-text">{{ err }}</span>
          <button
            type="button"
            class="ais-icon-btn ais-icon-btn--sm"
            (click)="importError.set(null)"
            aria-label="Dismiss"
          >
            <span class="material-symbols-outlined icon-sm">close</span>
          </button>
        </div>
      }

      <!-- Presets: non-expandable compact action bar when empty, expandable panel once saved or saving -->
      @if (!canExpandPresets()) {
        <div class="presets-bar">
          <span class="accordion-title">Presets</span>
          <div class="header-actions">
            @if (state.look().changedCount > 0) {
              <button
                type="button"
                class="ais-btn ais-btn--xs ais-btn--accent"
                (click)="workbench.resetParameters()"
                [attr.aria-label]="'Reset all (' + state.look().changedCount + ' changed)'"
                [matTooltip]="'Reset all (' + state.look().changedCount + ' changed)'"
              >
                <span class="material-symbols-outlined icon-sm">restart_alt</span>
                <span class="mono">{{ state.look().changedCount }}</span>
              </button>
            }

            <button
              type="button"
              class="ais-btn ais-btn--xs ais-btn--tonal"
              (click)="toggleSavePreset()"
              aria-label="Save preset"
              matTooltip="Save current look as preset"
            >
              <span class="material-symbols-outlined icon-sm">bookmark_add</span>
              <span>Save</span>
            </button>

            <button
              type="button"
              class="ais-icon-btn ais-icon-btn--sm"
              (click)="triggerImportPreset()"
              aria-label="Import preset JSON"
              matTooltip="Import preset JSON"
            >
              <span class="material-symbols-outlined icon-sm">upload</span>
            </button>
          </div>
        </div>
      }

      <mat-accordion multi class="ais-accordion">
        <!-- Expandable Presets section (only when saving or presets exist) -->
        @if (canExpandPresets()) {
          <mat-expansion-panel
            [expanded]="savingPreset() || !!openSections()['presets']"
            (expandedChange)="setSectionOpen('presets', $event)"
          >
            <mat-expansion-panel-header>
              <mat-panel-title>
                <span class="accordion-title">
                  Presets{{ state.presets().length > 0 ? ' (' + state.presets().length + ')' : '' }}
                </span>
              </mat-panel-title>
              <mat-panel-description>
                <div class="header-actions" (click)="$event.stopPropagation()">
                  @if (state.look().changedCount > 0) {
                    <button
                      type="button"
                      class="ais-btn ais-btn--xs ais-btn--accent"
                      (click)="workbench.resetParameters()"
                      [attr.aria-label]="'Reset all (' + state.look().changedCount + ' changed)'"
                      [matTooltip]="'Reset all (' + state.look().changedCount + ' changed)'"
                    >
                      <span class="material-symbols-outlined icon-sm">restart_alt</span>
                      <span class="mono">{{ state.look().changedCount }}</span>
                    </button>
                  }

                  <button
                    type="button"
                    class="ais-btn ais-btn--xs ais-btn--tonal"
                    (click)="toggleSavePreset()"
                    aria-label="Save preset"
                    matTooltip="Save current look as preset"
                  >
                    <span class="material-symbols-outlined icon-sm">bookmark_add</span>
                    <span>Save</span>
                  </button>

                  <button
                    type="button"
                    class="ais-icon-btn ais-icon-btn--sm"
                    (click)="triggerImportPreset()"
                    aria-label="Import preset JSON"
                    matTooltip="Import preset JSON"
                  >
                    <span class="material-symbols-outlined icon-sm">upload</span>
                  </button>
                </div>
              </mat-panel-description>
            </mat-expansion-panel-header>

            <div class="accordion-body">
              @if (savingPreset()) {
                <form class="inline-form" (ngSubmit)="submitSavePreset()">
                  <input
                    type="text"
                    class="ais-input ais-input--sm flex-1"
                    [ngModel]="newPresetName()"
                    (ngModelChange)="newPresetName.set($event)"
                    name="newPresetName"
                    placeholder="Preset name"
                    aria-label="Preset name"
                    maxlength="160"
                    (keydown.escape)="cancelSavePreset($event)"
                  />
                  <button
                    type="submit"
                    class="ais-icon-btn ais-icon-btn--sm confirm-btn"
                    aria-label="Confirm save preset"
                    title="Save"
                  >
                    <span class="material-symbols-outlined icon-sm">check</span>
                  </button>
                  <button
                    type="button"
                    class="ais-icon-btn ais-icon-btn--sm"
                    (click)="cancelSavePreset($event)"
                    aria-label="Cancel"
                    title="Cancel"
                  >
                    <span class="material-symbols-outlined icon-sm">close</span>
                  </button>
                </form>
              }

              @for (preset of state.presets(); track preset.id) {
                <div class="preset-row">
                  @if (editingPresetId() === preset.id) {
                    <form class="inline-form" (ngSubmit)="submitRenamePreset(preset.id)">
                      <input
                        type="text"
                        class="ais-input ais-input--sm flex-1"
                        [ngModel]="presetNameDraft()"
                        (ngModelChange)="presetNameDraft.set($event)"
                        name="presetRename"
                        [attr.aria-label]="'Rename ' + preset.name"
                        maxlength="160"
                        (keydown.escape)="editingPresetId.set(null)"
                      />
                      <button
                        type="submit"
                        class="ais-icon-btn ais-icon-btn--sm confirm-btn"
                        aria-label="Save name"
                        title="Save"
                      >
                        <span class="material-symbols-outlined icon-sm">check</span>
                      </button>
                      <button
                        type="button"
                        class="ais-icon-btn ais-icon-btn--sm"
                        (click)="editingPresetId.set(null)"
                        aria-label="Cancel"
                        title="Cancel"
                      >
                        <span class="material-symbols-outlined icon-sm">close</span>
                      </button>
                    </form>
                  } @else {
                    <button
                      type="button"
                      class="preset-apply"
                      (click)="workbench.applyPreset(preset.id)"
                    >
                      <span class="preset-name truncate" [title]="preset.name">{{ preset.name }}</span>
                      <span class="preset-count mono">
                        {{ presetValueCount(preset) }}
                        {{ presetValueCount(preset) === 1 ? 'value' : 'values' }}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm"
                      [matMenuTriggerFor]="presetMenu"
                      [attr.aria-label]="'Actions for ' + preset.name"
                      title="Actions"
                    >
                      <span class="material-symbols-outlined icon-sm">more_horiz</span>
                    </button>
                    <mat-menu #presetMenu="matMenu" panelClass="ais-menu-panel">
                      <button mat-menu-item (click)="workbench.applyPreset(preset.id)">Apply</button>
                      <button mat-menu-item (click)="exportPreset(preset)">Export JSON</button>
                      <button mat-menu-item (click)="startRenamePreset(preset)">Rename</button>
                      <button
                        mat-menu-item
                        class="ais-menu-item--danger"
                        (click)="workbench.deletePreset(preset.id)"
                      >
                        Delete
                      </button>
                    </mat-menu>
                  }
                </div>
              }
            </div>
          </mat-expansion-panel>
        }

        <!-- Dynamic Look sections -->
        @for (section of state.look().sections; track section) {
          @if (sectionParams(section).length > 0) {
            <mat-expansion-panel
              [expanded]="isSectionOpen(section)"
              (expandedChange)="setSectionOpen(section, $event)"
            >
              <mat-expansion-panel-header>
                <mat-panel-title>
                  <span class="accordion-title truncate">{{ sectionLabel(section) }}</span>
                  @if (changedCountInSection(section) > 0) {
                    <span class="changed-pill mono">
                      <span class="changed-dot"></span>
                      {{ changedCountInSection(section) }}
                    </span>
                  }
                </mat-panel-title>
                <mat-panel-description>
                  <div class="header-actions" (click)="$event.stopPropagation()">
                    @if (section === 'wardrobe') {
                      @if (changedCountInSection('wardrobe') > 0) {
                        <button
                          type="button"
                          class="ais-btn ais-btn--xs ais-btn--ghost"
                          (click)="workbench.resetWardrobe()"
                          aria-label="Reset wardrobe (show all)"
                          matTooltip="Show all hidden items"
                        >
                          <span class="material-symbols-outlined icon-sm">restart_alt</span>
                          <span>Reset</span>
                        </button>
                      }
                      <button
                        type="button"
                        class="ais-btn ais-btn--xs"
                        [class.ais-btn--primary]="state.wardrobePickMode()"
                        [class.ais-btn--tonal]="!state.wardrobePickMode()"
                        [attr.aria-pressed]="state.wardrobePickMode()"
                        (click)="workbench.toggleWardrobePickMode()"
                        [attr.aria-label]="
                          state.wardrobePickMode() ? 'Exit avatar pick mode' : 'Pick piece on avatar'
                        "
                        matTooltip="Tap or click directly on the 3D avatar to select a piece"
                      >
                        <span class="material-symbols-outlined icon-sm">my_location</span>
                        <span>Pick</span>
                      </button>
                    } @else {
                      <button
                        type="button"
                        class="ais-btn ais-btn--xs"
                        [class.ais-btn--accent]="
                          section === 'expressions' && changedCountInSection(section) > 0
                        "
                        [class.ais-btn--ghost]="
                          section !== 'expressions' || changedCountInSection(section) === 0
                        "
                        [class.btn-hidden]="
                          section !== 'expressions' && changedCountInSection(section) === 0
                        "
                        [disabled]="changedCountInSection(section) === 0"
                        (click)="workbench.resetParameters({ section })"
                        [attr.aria-label]="'Reset all ' + sectionLabel(section).toLowerCase()"
                        [matTooltip]="'Reset all ' + sectionLabel(section).toLowerCase()"
                      >
                        <span class="material-symbols-outlined icon-sm">restart_alt</span>
                        <span>{{ section === 'expressions' ? 'Reset All' : 'Reset' }}</span>
                      </button>
                    }
                  </div>
                </mat-panel-description>
              </mat-expansion-panel-header>

              <ng-template matExpansionPanelContent>
                <div class="accordion-body">
                @switch (section) {
                  @case ('wardrobe') {
                    <app-wardrobe-section />
                  }

                  @case ('expressions') {
                    <div class="dense-list">
                      @for (desc of sectionParams('expressions'); track desc.id) {
                        <div class="expr-row" [class.param-changed]="desc.changed">
                          <span class="expr-label truncate" [title]="desc.label">
                            {{ desc.label }}
                          </span>
                          <input
                            type="range"
                            class="ais-range flex-1"
                            [attr.aria-label]="desc.label"
                            [min]="desc.min ?? 0"
                            [max]="desc.max ?? 1"
                            [step]="desc.step ?? 0.01"
                            [value]="asNumber(desc.value)"
                            (input)="onNumberInput(desc.id, $event)"
                          />
                          <input
                            type="text"
                            inputmode="decimal"
                            class="ais-input expr-num mono"
                            [class.expr-num--changed]="desc.changed"
                            [attr.aria-label]="desc.label + ' value'"
                            [value]="
                              editingExprId() === desc.id
                                ? exprDraft()
                                : asNumber(desc.value).toFixed(2)
                            "
                            (focus)="startExprEdit(desc, $event)"
                            (input)="exprDraft.set($any($event.target).value)"
                            (blur)="commitExprEdit(desc)"
                            (keydown.enter)="commitExprEdit(desc, $event)"
                            (keydown.escape)="cancelExprEdit($event)"
                          />
                          <button
                            type="button"
                            class="ais-icon-btn ais-icon-btn--sm reset-tiny"
                            [class.btn-hidden]="!desc.changed"
                            [disabled]="!desc.changed"
                            (click)="workbench.resetParameters({ ids: [desc.id] })"
                            [attr.aria-label]="'Reset ' + desc.label"
                            [title]="'Reset ' + desc.label"
                          >
                            <span class="material-symbols-outlined icon-sm">restart_alt</span>
                          </button>
                        </div>
                      }
                    </div>
                  }

                  @case ('springBones') {
                    <div class="group-stack">
                      @for (group of springGroups(); track group.key) {
                        <div class="sub-group">
                          <div class="sub-group__header">
                            <span
                              class="sub-group__label truncate"
                              [class.sub-group__label--changed]="group.changed"
                            >
                              {{ group.label }}
                            </span>
                            <button
                              type="button"
                              class="ais-icon-btn ais-icon-btn--sm reset-tiny"
                              [class.btn-hidden]="!group.changed"
                              [disabled]="!group.changed"
                              (click)="resetGroup(group.params)"
                              [attr.aria-label]="'Reset ' + group.label"
                              [title]="'Reset ' + group.label"
                            >
                              <span class="material-symbols-outlined icon-sm">restart_alt</span>
                            </button>
                          </div>
                          @for (desc of group.params; track desc.id) {
                            <div class="param-card" [class.param-changed]="desc.changed">
                              <div class="param-card__top">
                                <span class="param-label truncate" [title]="desc.label">
                                  {{ desc.label }}
                                </span>
                                <div class="param-card__val">
                                  <span class="mono val-text" [class.val-text--changed]="desc.changed">
                                    {{ formatValue(desc) }}
                                  </span>
                                  <button
                                    type="button"
                                    class="ais-icon-btn ais-icon-btn--sm reset-tiny"
                                    [class.btn-hidden]="!desc.changed"
                                    [disabled]="!desc.changed"
                                    (click)="workbench.resetParameters({ ids: [desc.id] })"
                                    [attr.aria-label]="'Reset ' + desc.label"
                                    [title]="'Reset ' + desc.label"
                                  >
                                    <span class="material-symbols-outlined icon-sm">restart_alt</span>
                                  </button>
                                </div>
                              </div>
                              <input
                                type="range"
                                class="ais-range"
                                [attr.aria-label]="
                                  desc.groupLabel ? desc.groupLabel + ' ' + desc.label : desc.label
                                "
                                [min]="desc.min ?? 0"
                                [max]="desc.max ?? 1"
                                [step]="desc.step ?? 0.01"
                                [value]="asNumber(desc.value)"
                                (input)="onNumberInput(desc.id, $event)"
                              />
                            </div>
                          }
                        </div>
                      }
                    </div>
                  }

                  @case ('lookAt') {
                    <div class="param-stack">
                      @if (lookAtEnabledParam(); as enabledParam) {
                        <div class="bool-row" [class.param-changed]="enabledParam.changed">
                          <span class="param-label truncate">{{ enabledParam.label }}</span>
                          <mat-slide-toggle
                            class="ais-toggle"
                            [hideIcon]="true"
                            [checked]="!!enabledParam.value"
                            [aria-label]="enabledParam.label"
                            (change)="setSingleParam(enabledParam.id, $event.checked)"
                          />
                        </div>
                      }
                      @if (isLookAtEnabled()) {
                        @for (desc of lookAtTargetParams(); track desc.id) {
                          <div class="param-card" [class.param-changed]="desc.changed">
                            <div class="param-card__top">
                              <span class="param-label truncate" [title]="desc.label">
                                {{ desc.label }}
                              </span>
                              <div class="param-card__val">
                                <span class="mono val-text" [class.val-text--changed]="desc.changed">
                                  {{ formatValue(desc) }}
                                </span>
                                <button
                                  type="button"
                                  class="ais-icon-btn ais-icon-btn--sm reset-tiny"
                                  [class.btn-hidden]="!desc.changed"
                                  [disabled]="!desc.changed"
                                  (click)="workbench.resetParameters({ ids: [desc.id] })"
                                  [attr.aria-label]="'Reset ' + desc.label"
                                  [title]="'Reset ' + desc.label"
                                >
                                  <span class="material-symbols-outlined icon-sm">restart_alt</span>
                                </button>
                              </div>
                            </div>
                            <input
                              type="range"
                              class="ais-range"
                              [attr.aria-label]="desc.label"
                              [min]="desc.min ?? 0"
                              [max]="desc.max ?? 1"
                              [step]="desc.step ?? 0.01"
                              [value]="asNumber(desc.value)"
                              (input)="onNumberInput(desc.id, $event)"
                            />
                          </div>
                        }
                      }
                    </div>
                  }

                  @case ('materials') {
                    <div class="param-stack">
                      @if (materialGroups().length > 1) {
                        <select
                          class="ais-select ais-select--sm mat-select"
                          aria-label="Material"
                          [ngModel]="effectiveMaterialGroup()"
                          (ngModelChange)="selectedMaterialGroup.set($event)"
                        >
                          <option value="__all__">
                            All materials ({{ materialGroups().length }})
                          </option>
                          @for (g of materialGroups(); track g.key) {
                            <option [value]="g.key">
                              {{ g.changed ? '• ' + g.label : g.label }}
                            </option>
                          }
                        </select>
                      }

                      @if (effectiveMaterialGroup() === '__all__' && materialGroups().length > 1) {
                        @for (row of allMaterialPropertyRows(); track row.propKey) {
                          <div class="param-card" [class.param-changed]="row.changed">
                            <div class="param-card__top">
                              <span class="param-label truncate" [title]="row.label">
                                {{ row.label }}
                              </span>
                              <div class="param-card__val">
                                <span class="mono val-text" [class.val-text--changed]="row.changed">
                                  {{ formatAvgValue(row.params[0], row.avgValue) }}
                                </span>
                                <button
                                  type="button"
                                  class="ais-icon-btn ais-icon-btn--sm reset-tiny"
                                  [class.btn-hidden]="!row.changed"
                                  [disabled]="!row.changed"
                                  (click)="resetGroup(row.params)"
                                  [attr.aria-label]="'Reset ' + row.label"
                                  [title]="'Reset ' + row.label"
                                >
                                  <span class="material-symbols-outlined icon-sm">restart_alt</span>
                                </button>
                              </div>
                            </div>
                            <input
                              type="range"
                              class="ais-range"
                              [attr.aria-label]="'All materials ' + row.label"
                              [min]="row.min"
                              [max]="row.max"
                              [step]="row.step"
                              [value]="clamp(row.avgValue, row.min, row.max)"
                              (input)="onAllMaterialInput(row, $event)"
                            />
                          </div>
                        }
                      } @else {
                        @for (desc of activeMaterialGroupParams(); track desc.id) {
                          <div class="param-card" [class.param-changed]="desc.changed">
                            <div class="param-card__top">
                              <span class="param-label truncate" [title]="desc.label">
                                {{ desc.label }}
                              </span>
                              <div class="param-card__val">
                                <span class="mono val-text" [class.val-text--changed]="desc.changed">
                                  {{ formatValue(desc) }}
                                </span>
                                <button
                                  type="button"
                                  class="ais-icon-btn ais-icon-btn--sm reset-tiny"
                                  [class.btn-hidden]="!desc.changed"
                                  [disabled]="!desc.changed"
                                  (click)="workbench.resetParameters({ ids: [desc.id] })"
                                  [attr.aria-label]="'Reset ' + desc.label"
                                  [title]="'Reset ' + desc.label"
                                >
                                  <span class="material-symbols-outlined icon-sm">restart_alt</span>
                                </button>
                              </div>
                            </div>
                            <input
                              type="range"
                              class="ais-range"
                              [attr.aria-label]="
                                desc.groupLabel ? desc.groupLabel + ' ' + desc.label : desc.label
                              "
                              [min]="desc.min ?? 0"
                              [max]="desc.max ?? 1"
                              [step]="desc.step ?? 0.01"
                              [value]="asNumber(desc.value)"
                              (input)="onNumberInput(desc.id, $event)"
                            />
                          </div>
                        }
                      }
                    </div>
                  }

                  @case ('lighting') {
                    <div class="param-stack">
                      @for (desc of sectionParams('lighting'); track desc.id) {
                        <div class="param-card" [class.param-changed]="desc.changed">
                          <div class="param-card__top">
                            <span class="param-label truncate" [title]="desc.label">
                              {{ desc.label }}
                            </span>
                            <div class="param-card__val">
                              <span class="mono val-text" [class.val-text--changed]="desc.changed">
                                {{ formatValue(desc) }}
                              </span>
                              <button
                                type="button"
                                class="ais-icon-btn ais-icon-btn--sm reset-tiny"
                                [class.btn-hidden]="!desc.changed"
                                [disabled]="!desc.changed"
                                (click)="workbench.resetParameters({ ids: [desc.id] })"
                                [attr.aria-label]="'Reset ' + desc.label"
                                [title]="'Reset ' + desc.label"
                              >
                                <span class="material-symbols-outlined icon-sm">restart_alt</span>
                              </button>
                            </div>
                          </div>
                          <input
                            type="range"
                            class="ais-range"
                            [attr.aria-label]="desc.label"
                            [min]="desc.min ?? 0"
                            [max]="desc.max ?? 1"
                            [step]="desc.step ?? 0.01"
                            [value]="asNumber(desc.value)"
                            (input)="onNumberInput(desc.id, $event)"
                          />
                        </div>
                      }
                    </div>
                  }
                }
                </div>
              </ng-template>
            </mat-expansion-panel>
          }
        }
      </mat-accordion>
    </div>
  `,
  styles: `
    .look-root {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .hidden-input {
      display: none;
    }

    .notice-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .notice-text {
      min-width: 0;
      flex: 1;
    }

    .presets-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      height: 40px;
      padding: 0 12px;
      border-radius: var(--radius-md);
      border: 1px solid var(--v4-border-subtle);
      background: var(--v4-bg-stage);
    }

    .accordion-title {
      font-size: 12px;
      font-weight: 600;
      color: var(--v4-text-primary);
    }

    .changed-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 10px;
      color: var(--v4-text-link);
      margin-left: 2px;
    }

    .changed-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--v4-text-link);
    }

    .header-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }

    .accordion-body {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .inline-form {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .flex-1 {
      flex: 1 1 auto;
      min-width: 0;
    }

    .confirm-btn {
      background: var(--v4-composer-send-bg);
      color: var(--v4-composer-send-fg);
    }

    .preset-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 6px 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--v4-border-subtle);
      background: var(--v4-bg-stage);
    }

    .preset-apply {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      flex: 1 1 auto;
      min-width: 0;
      padding: 2px 4px;
      border: 0;
      background: transparent;
      text-align: left;
      cursor: pointer;
    }

    .preset-apply:hover .preset-name {
      color: var(--v4-text-link);
    }

    .preset-name {
      font-size: 12px;
      font-weight: 500;
      color: var(--v4-text-primary);
      max-width: 100%;
    }

    .preset-count {
      font-size: 10px;
      color: var(--v4-text-secondary);
    }

    .dense-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .expr-row {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 32px;
      padding: 4px 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--v4-border-subtle);
      background: var(--v4-bg-stage);
    }

    .expr-label {
      width: 72px;
      flex-shrink: 0;
      font-size: 12px;
      color: var(--v4-text-primary);
    }

    .expr-num {
      width: 48px;
      height: 24px;
      padding: 0 6px;
      text-align: right;
      font-size: 11px;
      flex-shrink: 0;
    }

    .expr-num--changed {
      color: var(--v4-text-link);
      border-color: var(--v4-text-link);
      font-weight: 500;
    }

    .group-stack {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .sub-group {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .sub-group__header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 2px 4px;
    }

    .sub-group__label {
      font-size: 11px;
      font-weight: 500;
      color: var(--v4-text-secondary);
    }

    .sub-group__label--changed {
      color: var(--v4-text-link);
    }

    .param-stack {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .param-card {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 8px 10px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--v4-border-subtle);
      background: var(--v4-bg-stage);
    }

    .param-changed {
      border-color: var(--v4-text-link);
    }

    .param-card__top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .param-card__val {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }

    .param-label {
      font-size: 12px;
      color: var(--v4-text-primary);
    }

    .val-text {
      font-size: 11px;
      color: var(--v4-text-secondary);
    }

    .val-text--changed {
      color: var(--v4-text-link);
      font-weight: 500;
    }

    .bool-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      min-height: 40px;
      padding: 6px 10px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--v4-border-subtle);
      background: var(--v4-bg-stage);
    }

    .mat-select {
      width: 100%;
    }

    .reset-tiny {
      width: 24px;
      height: 24px;
    }

    .btn-hidden {
      visibility: hidden;
      pointer-events: none;
    }
  `,
})
export class LookTabComponent {
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);

  private readonly importInputRef = viewChild<ElementRef<HTMLInputElement>>('importInput');

  readonly openSections = signal<Record<string, boolean>>({
    presets: false,
    wardrobe: true,
    expressions: true,
    springBones: false,
    lookAt: false,
    materials: false,
  });

  readonly selectedMaterialGroup = signal<string>('__all__');
  readonly savingPreset = signal(false);
  readonly newPresetName = signal('');
  readonly editingPresetId = signal<string | null>(null);
  readonly presetNameDraft = signal('');
  readonly importError = signal<string | null>(null);

  readonly editingExprId = signal<string | null>(null);
  readonly exprDraft = signal('');

  readonly canExpandPresets = computed(
    () => this.state.presets().length > 0 || this.savingPreset(),
  );

  readonly paramsBySection = computed(() => {
    const map = new Map<LookParameterSection, LookParameterDescriptor[]>();
    for (const param of this.state.look().parameters) {
      const list = map.get(param.section);
      if (list) list.push(param);
      else map.set(param.section, [param]);
    }
    return map;
  });

  readonly springGroups = computed(() => {
    const list = this.paramsBySection().get('springBones') ?? [];
    const groups: Array<{
      key: string;
      label: string;
      params: LookParameterDescriptor[];
      changed: boolean;
    }> = [];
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
  });

  readonly materialGroups = computed(() => {
    const list = this.paramsBySection().get('materials') ?? [];
    const groups: Array<{
      key: string;
      label: string;
      params: LookParameterDescriptor[];
      changed: boolean;
    }> = [];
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
  });

  readonly effectiveMaterialGroup = computed(() => {
    const sel = this.selectedMaterialGroup();
    if (sel === '__all__' || this.materialGroups().some((g) => g.key === sel)) return sel;
    return '__all__';
  });

  readonly activeMaterialGroupParams = computed(() => {
    const groups = this.materialGroups();
    const sel = this.effectiveMaterialGroup();
    return (groups.find((g) => g.key === sel) ?? groups[0])?.params ?? [];
  });

  readonly allMaterialPropertyRows = computed(() => {
    const list = this.paramsBySection().get('materials') ?? [];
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
  });

  readonly lookAtEnabledParam = computed(() =>
    (this.paramsBySection().get('lookAt') ?? []).find((p) => p.id === 'lookAt.enabled') ?? null,
  );

  readonly lookAtTargetParams = computed(() =>
    (this.paramsBySection().get('lookAt') ?? []).filter((p) => p.id !== 'lookAt.enabled'),
  );

  readonly isLookAtEnabled = computed(() => Boolean(this.lookAtEnabledParam()?.value));

  constructor() {
    effect(() => {
      if (this.state.wardrobePickMode() || this.state.wardrobeSelectedIds().length > 0) {
        this.openSections.update((prev) => (prev['wardrobe'] ? prev : { ...prev, wardrobe: true }));
      }
    });
  }

  sectionLabel(section: LookParameterSection): string {
    return SECTION_LABELS[section];
  }

  sectionParams(section: LookParameterSection): LookParameterDescriptor[] {
    return this.paramsBySection().get(section) ?? [];
  }

  changedCountInSection(section: LookParameterSection): number {
    if (section === 'wardrobe') return this.state.wardrobe().hiddenCount;
    return this.sectionParams(section).filter((p) => p.changed).length;
  }

  isSectionOpen(section: LookParameterSection): boolean {
    const sections = this.state.look().sections;
    const open = this.openSections();
    if (sections.length === 1 && section === 'lighting') {
      return open['lighting'] !== false;
    }
    return Boolean(open[section]);
  }

  toggleSection(key: string): void {
    const singleLighting = this.state.look().sections.length === 1;
    this.openSections.update((prev) => {
      const current =
        key === 'lighting' && singleLighting && prev['lighting'] === undefined
          ? true
          : Boolean(prev[key]);
      return { ...prev, [key]: !current };
    });
  }

  asNumber(val: number | boolean): number {
    return typeof val === 'number' ? val : Number(val) || 0;
  }

  clamp(v: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, v));
  }

  formatValue(desc: LookParameterDescriptor): string {
    return formatParamValue(desc, this.asNumber(desc.value));
  }

  formatAvgValue(desc: LookParameterDescriptor, avg: number): string {
    return formatParamValue(desc, avg);
  }

  onNumberInput(id: string, e: Event): void {
    const val = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(val)) {
      this.workbench.setParameters({ [id]: val });
    }
  }

  onAllMaterialInput(
    row: { params: LookParameterDescriptor[]; min: number; max: number },
    e: Event,
  ): void {
    const nextVal = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(nextVal)) return;
    const batch: Record<string, number> = {};
    for (const p of row.params) {
      const min = p.min ?? row.min;
      const max = p.max ?? row.max;
      batch[p.id] = Math.min(max, Math.max(min, nextVal));
    }
    this.workbench.setParameters(batch);
  }

  resetGroup(params: LookParameterDescriptor[]): void {
    this.workbench.resetParameters({ ids: params.map((p) => p.id) });
  }

  startExprEdit(desc: LookParameterDescriptor, e: FocusEvent): void {
    this.editingExprId.set(desc.id);
    this.exprDraft.set(this.asNumber(desc.value).toFixed(2));
    (e.target as HTMLInputElement).select();
  }

  commitExprEdit(desc: LookParameterDescriptor, e?: Event): void {
    if (e) {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
    }
    if (this.editingExprId() !== desc.id) return;
    const parsed = Number.parseFloat(this.exprDraft());
    if (Number.isFinite(parsed)) {
      const min = desc.min ?? 0;
      const max = desc.max ?? 1;
      const clamped = Math.min(max, Math.max(min, parsed));
      this.workbench.setParameters({ [desc.id]: Number(clamped.toFixed(3)) });
    }
    this.editingExprId.set(null);
  }

  cancelExprEdit(e: Event): void {
    e.preventDefault();
    e.stopPropagation();
    this.editingExprId.set(null);
    (e.target as HTMLInputElement).blur();
  }

  toggleSavePreset(): void {
    this.savingPreset.update((v) => !v);
    this.openSections.update((prev) => ({ ...prev, presets: true }));
  }

  cancelSavePreset(e: Event): void {
    e.preventDefault();
    e.stopPropagation();
    this.savingPreset.set(false);
    this.newPresetName.set('');
  }

  submitSavePreset(): void {
    const trimmed = this.newPresetName().trim();
    if (!trimmed) return;
    this.workbench.savePreset(trimmed);
    this.newPresetName.set('');
    this.savingPreset.set(false);
    this.openSections.update((prev) => ({ ...prev, presets: true }));
  }

  startRenamePreset(preset: ParameterPresetRecord): void {
    this.editingPresetId.set(preset.id);
    this.presetNameDraft.set(preset.name);
  }

  submitRenamePreset(presetId: string): void {
    const trimmed = this.presetNameDraft().trim();
    if (trimmed) {
      this.workbench.renamePreset(presetId, trimmed);
    }
    this.editingPresetId.set(null);
  }

  exportPreset(preset: ParameterPresetRecord): void {
    downloadPresetJson(preset);
  }

  presetValueCount(preset: ParameterPresetRecord): number {
    return Object.keys(preset.values).length;
  }

  triggerImportPreset(): void {
    const input = this.importInputRef()?.nativeElement;
    if (!input) return;
    input.value = '';
    input.click();
  }

  async onImportFileChange(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this.importError.set(null);
    try {
      const text = await file.text();
      const raw = JSON.parse(text) as Record<string, unknown>;
      if (!raw || typeof raw !== 'object' || !raw['values'] || typeof raw['values'] !== 'object') {
        throw new Error('Not a valid preset file.');
      }
      const name =
        typeof raw['name'] === 'string' && raw['name'].trim().length > 0
          ? raw['name'].trim()
          : file.name.replace(/\.json$/i, '');
      const cleanedValues: Record<string, number | boolean> = {};
      for (const [k, v] of Object.entries(raw['values'] as Record<string, unknown>)) {
        if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') {
          cleanedValues[k] = v;
        }
      }
      if (Object.keys(cleanedValues).length === 0) {
        throw new Error('Preset contains no parameter values.');
      }
      this.workbench.importPreset({
        format: 'vrm-playground-preset',
        version: typeof raw['version'] === 'string' ? raw['version'] : '1.0',
        name,
        values: cleanedValues,
      });
      this.openSections.update((prev) => ({ ...prev, presets: true }));
    } catch (err) {
      this.importError.set(err instanceof Error ? err.message : 'Could not read preset JSON.');
    }
  }

  setSectionOpen(key: string, expanded: boolean): void {
    this.openSections.update((prev) => (prev[key] === expanded ? prev : { ...prev, [key]: expanded }));
  }

  setSingleParam(id: string, value: number | boolean): void {
    this.workbench.setParameters({ [id]: value });
  }
}
