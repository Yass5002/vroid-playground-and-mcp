import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatMenuModule } from '@angular/material/menu';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import {
  type SceneObjectMaterialMode,
  type SceneObjectRole,
  type SceneObjectSummary,
  type VrmHumanBoneName,
} from '../../../core';
import { BenchStateService } from '../../services/bench-state.service';
import { BenchWorkbenchService } from '../../services/bench-workbench.service';

const ROLE_OPTIONS: ReadonlyArray<{ id: SceneObjectRole; label: string }> = [
  { id: 'prop', label: 'Prop' },
  { id: 'surface', label: 'Surface' },
  { id: 'environment', label: 'Env' },
  { id: 'media', label: 'Media' },
];

const ATTACH_BONES: ReadonlyArray<{ bone: VrmHumanBoneName; label: string; short: string }> = [
  { bone: 'rightHand', label: 'Right Hand', short: 'R Hand' },
  { bone: 'leftHand', label: 'Left Hand', short: 'L Hand' },
  { bone: 'head', label: 'Head', short: 'Head' },
  { bone: 'upperChest', label: 'Chest', short: 'Chest' },
  { bone: 'hips', label: 'Hips', short: 'Hips' },
];

@Component({
  selector: 'app-scene-tab',
  standalone: true,
  imports: [FormsModule, MatMenuModule, MatSlideToggleModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .sc-pane {
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .sc-top-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .sc-top-actions__primary {
      flex: 1 1 auto;
    }

    .sc-section {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .sc-section__head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .sc-section__title {
      margin: 0;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--v4-text-secondary);
    }

    .sc-group {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .sc-group__label {
      font-size: 10.5px;
      font-weight: 600;
      color: var(--v4-text-secondary);
      padding: 0 2px;
    }

    .sc-row {
      display: flex;
      align-items: center;
      gap: 4px;
      min-height: 44px;
      padding: 4px 6px 4px 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      transition: border-color var(--duration-fast) var(--ease-v4-out),
                  background-color var(--duration-fast) var(--ease-v4-out);
    }

    .sc-row--selected {
      border-color: var(--v4-text-link);
      background: var(--glass-active-bg);
    }

    .sc-row__select {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
      padding: 4px 2px;
      border: 0;
      background: transparent;
      color: inherit;
      text-align: left;
      cursor: pointer;
    }

    .sc-row__name {
      max-width: 100%;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--v4-text-primary);
    }

    .sc-row__meta {
      font-family: var(--font-family-mono);
      font-size: 10.5px;
      font-variant-numeric: tabular-nums;
      color: var(--v4-text-secondary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
    }

    .sc-row__actions {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }

    .sc-inspector {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 10px;
      border-radius: var(--radius-md);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
    }

    .sc-inspector__header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }

    .sc-name-input {
      flex: 1 1 auto;
      min-width: 0;
      height: 32px;
      padding: 0 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-interactive-bg);
      color: var(--v4-text-primary);
      font-family: var(--font-family-ui);
      font-size: 12.5px;
      font-weight: 600;
    }

    .sc-name-input:focus {
      outline: 2px solid var(--v4-composer-focus-ring);
      outline-offset: -1px;
    }

    .sc-warn-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 10px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--color-markdown-alert-warning);
      background: rgba(217, 119, 6, 0.1);
      font-size: 11.5px;
      line-height: 1.35;
      color: var(--v4-text-primary);
    }

    .sc-action-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }

    .sc-action-grid--3 {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .sc-vec-group {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .sc-vec-label {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      color: var(--v4-text-secondary);
    }

    .sc-vec-row {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 4px;
    }

    .sc-num-field {
      display: flex;
      align-items: center;
      gap: 4px;
      height: 32px;
      padding: 0 6px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-interactive-bg);
    }

    .sc-num-field__axis {
      font-family: var(--font-family-mono);
      font-size: 10px;
      font-weight: 600;
      color: var(--v4-text-secondary);
      flex-shrink: 0;
    }

    .sc-num-field__input {
      width: 100%;
      min-width: 0;
      border: 0;
      background: transparent;
      color: var(--v4-text-primary);
      font-family: var(--font-family-mono);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      outline: none;
    }

    .sc-select {
      width: 100%;
      height: 34px;
      padding: 0 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-interactive-bg);
      color: var(--v4-text-primary);
      font-family: var(--font-family-ui);
      font-size: 12px;
    }

    .sc-select option {
      background: var(--v4-bg-surface);
      color: var(--v4-text-primary);
    }

    .sc-sub-divider {
      height: 1px;
      background: var(--v4-border-subtle);
      margin: 2px 0;
    }

    .sc-empty {
      margin: 0;
      font-size: 12px;
      line-height: 1.45;
      color: var(--v4-text-secondary);
    }

    .sc-track-meta {
      font-family: var(--font-family-mono);
      font-size: 10.5px;
      font-variant-numeric: tabular-nums;
      color: var(--v4-text-secondary);
    }

    .sc-notice-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
  `,
  template: `
    <div class="sc-pane">
      <!-- Top actions: Add File + Project Import/Export -->
      <div class="sc-top-actions">
        <button
          type="button"
          class="ais-btn ais-btn--primary sc-top-actions__primary"
          title="Import .glb, .obj/.mtl, .fbx, .stl, .ply, image, or video"
          (click)="workbench.openSceneObjectPicker()"
        >
          <span class="material-symbols-outlined icon-sm">add_box</span>
          <span>Add object</span>
        </button>

        <button
          type="button"
          class="ais-icon-btn"
          aria-label="Import scene project"
          title="Import .vrmscene.json"
          (click)="workbench.openSceneProjectPicker()"
        >
          <span class="material-symbols-outlined icon-sm">upload_file</span>
        </button>

        <button
          type="button"
          class="ais-icon-btn"
          [disabled]="objects().length === 0"
          aria-label="Export scene project"
          title="Export .vrmscene.json"
          (click)="workbench.exportSceneProjectFile()"
        >
          <span class="material-symbols-outlined icon-sm">save_alt</span>
        </button>
      </div>

      @if (workbench.sceneObjectError(); as err) {
        <div role="alert" class="ais-notice ais-notice--error sc-notice-row">
          <span>{{ err }}</span>
          <button
            type="button"
            class="ais-icon-btn ais-icon-btn--sm"
            aria-label="Dismiss error"
            (click)="workbench.sceneObjectError.set(null)"
          >
            <span class="material-symbols-outlined icon-sm">close</span>
          </button>
        </div>
      }

      <!-- Outliner -->
      <section class="sc-section" aria-label="Scene objects outliner">
        <div class="sc-section__head">
          <h2 class="sc-section__title">Stage ({{ objects().length }})</h2>
          @if (objects().length > 0) {
            <button
              type="button"
              class="ais-btn ais-btn--xs ais-btn--ghost"
              title="Remove all scene objects"
              (click)="workbench.removeSceneObject(undefined, true)"
            >
              Clear all
            </button>
          }
        </div>

        @if (objects().length === 0) {
          <p class="sc-empty">
            Drop .glb, .gltf, .obj, .fbx, .stl, .ply, or image/video files onto the viewport, or click Add object above.
          </p>
        } @else {
          @if (attachedObjects().length > 0) {
            <div class="sc-group">
              <span class="sc-group__label">Attached to avatar</span>
              @for (obj of attachedObjects(); track obj.id) {
                <div
                  class="sc-row"
                  [class.sc-row--selected]="obj.id === selectedId()"
                >
                  <button
                    type="button"
                    class="sc-row__select"
                    (click)="workbench.selectSceneObject(obj.id)"
                  >
                    <span class="sc-row__name truncate">{{ obj.name }}</span>
                    <span class="sc-row__meta">{{ formatObjectMeta(obj) }}</span>
                  </button>
                  <div class="sc-row__actions">
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm"
                      [attr.aria-label]="(obj.visible ? 'Hide ' : 'Show ') + obj.name"
                      (click)="workbench.updateSceneObject(obj.id, { visible: !obj.visible })"
                    >
                      <span class="material-symbols-outlined icon-sm">
                        {{ obj.visible ? 'visibility' : 'visibility_off' }}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm"
                      [attr.aria-label]="'Focus ' + obj.name"
                      (click)="workbench.focusSceneObject(obj.id)"
                    >
                      <span class="material-symbols-outlined icon-sm">center_focus_strong</span>
                    </button>
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--danger"
                      [disabled]="obj.locked"
                      [attr.aria-label]="'Delete ' + obj.name"
                      (click)="workbench.removeSceneObject(obj.id)"
                    >
                      <span class="material-symbols-outlined icon-sm">delete</span>
                    </button>
                  </div>
                </div>
              }
            </div>
          }

          @if (stageObjects().length > 0) {
            <div class="sc-group">
              <span class="sc-group__label">On stage</span>
              @for (obj of stageObjects(); track obj.id) {
                <div
                  class="sc-row"
                  [class.sc-row--selected]="obj.id === selectedId()"
                >
                  <button
                    type="button"
                    class="sc-row__select"
                    (click)="workbench.selectSceneObject(obj.id)"
                  >
                    <span class="sc-row__name truncate">{{ obj.name }}</span>
                    <span class="sc-row__meta">{{ formatObjectMeta(obj) }}</span>
                  </button>
                  <div class="sc-row__actions">
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm"
                      [attr.aria-label]="(obj.visible ? 'Hide ' : 'Show ') + obj.name"
                      (click)="workbench.updateSceneObject(obj.id, { visible: !obj.visible })"
                    >
                      <span class="material-symbols-outlined icon-sm">
                        {{ obj.visible ? 'visibility' : 'visibility_off' }}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm"
                      [attr.aria-label]="(obj.locked ? 'Unlock ' : 'Lock ') + obj.name"
                      (click)="workbench.updateSceneObject(obj.id, { locked: !obj.locked })"
                    >
                      <span class="material-symbols-outlined icon-sm">
                        {{ obj.locked ? 'lock' : 'lock_open' }}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--danger"
                      [disabled]="obj.locked"
                      [attr.aria-label]="'Delete ' + obj.name"
                      (click)="workbench.removeSceneObject(obj.id)"
                    >
                      <span class="material-symbols-outlined icon-sm">delete</span>
                    </button>
                  </div>
                </div>
              }
            </div>
          }

          @if (environmentObjects().length > 0) {
            <div class="sc-group">
              <span class="sc-group__label">Environment</span>
              @for (obj of environmentObjects(); track obj.id) {
                <div
                  class="sc-row"
                  [class.sc-row--selected]="obj.id === selectedId()"
                >
                  <button
                    type="button"
                    class="sc-row__select"
                    (click)="workbench.selectSceneObject(obj.id)"
                  >
                    <span class="sc-row__name truncate">{{ obj.name }}</span>
                    <span class="sc-row__meta">{{ formatObjectMeta(obj) }}</span>
                  </button>
                  <div class="sc-row__actions">
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm"
                      [attr.aria-label]="(obj.visible ? 'Hide ' : 'Show ') + obj.name"
                      (click)="workbench.updateSceneObject(obj.id, { visible: !obj.visible })"
                    >
                      <span class="material-symbols-outlined icon-sm">
                        {{ obj.visible ? 'visibility' : 'visibility_off' }}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm"
                      [attr.aria-label]="(obj.locked ? 'Unlock ' : 'Lock ') + obj.name"
                      (click)="workbench.updateSceneObject(obj.id, { locked: !obj.locked })"
                    >
                      <span class="material-symbols-outlined icon-sm">
                        {{ obj.locked ? 'lock' : 'lock_open' }}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="ais-icon-btn ais-icon-btn--sm ais-icon-btn--danger"
                      [disabled]="obj.locked"
                      [attr.aria-label]="'Delete ' + obj.name"
                      (click)="workbench.removeSceneObject(obj.id)"
                    >
                      <span class="material-symbols-outlined icon-sm">delete</span>
                    </button>
                  </div>
                </div>
              }
            </div>
          }
        }
      </section>

      <!-- Selected Object Inspector -->
      @if (selectedObject(); as sel) {
        <section class="sc-inspector" aria-label="Selected object inspector">
          <div class="sc-inspector__header">
            <input
              type="text"
              class="sc-name-input"
              aria-label="Object name"
              [value]="sel.name"
              (change)="onRename(sel.id, $event)"
            />
            <button
              type="button"
              class="ais-icon-btn ais-icon-btn--sm"
              aria-label="Focus selected object"
              title="Frame in camera"
              (click)="workbench.focusSceneObject(sel.id)"
            >
              <span class="material-symbols-outlined icon-sm">center_focus_strong</span>
            </button>
            <button
              type="button"
              class="ais-icon-btn ais-icon-btn--sm"
              aria-label="Deselect object"
              title="Deselect"
              (click)="workbench.selectSceneObject(null)"
            >
              <span class="material-symbols-outlined icon-sm">close</span>
            </button>
          </div>

          <!-- Role Switcher -->
          <div class="ais-segmented ais-segmented--full" role="radiogroup" aria-label="Object role">
            @for (r of roleOptions; track r.id) {
              <button
                type="button"
                role="radio"
                class="ais-segmented__btn"
                [class.ais-segmented__btn--active]="sel.role === r.id"
                [attr.aria-checked]="sel.role === r.id"
                (click)="workbench.updateSceneObject(sel.id, { role: r.id })"
              >
                {{ r.label }}
              </button>
            }
          </div>

          <!-- Non-blocking Scale Check Banner -->
          @if (sel.scaleWarning; as warn) {
            <div class="sc-warn-banner" role="status">
              <span>{{ warn.message }}</span>
              <button
                type="button"
                class="ais-btn ais-btn--xs ais-btn--primary"
                (click)="applyScaleFix(sel, warn.suggestedScale)"
              >
                Fix
              </button>
            </div>
          }

          <!-- Placement & Ownership -->
          <div class="sc-action-grid">
            <button
              type="button"
              class="ais-btn ais-btn--sm ais-btn--tonal"
              [disabled]="sel.locked"
              (click)="workbench.groundSceneObject(sel.id, 0)"
            >
              <span class="material-symbols-outlined icon-sm">vertical_align_bottom</span>
              <span>Ground Y=0</span>
            </button>

            <button
              type="button"
              class="ais-btn ais-btn--sm ais-btn--tonal"
              [disabled]="sel.locked || otherSurfaces().length === 0"
              [matMenuTriggerFor]="placeOnMenu"
            >
              <span class="material-symbols-outlined icon-sm">layers</span>
              <span>Place on</span>
            </button>
            <mat-menu #placeOnMenu="matMenu" class="ais-menu-panel">
              @for (target of otherSurfaces(); track target.id) {
                <button mat-menu-item (click)="workbench.placeSceneObjectOn(sel.id, target.id)">
                  {{ target.name }}
                </button>
              }
            </mat-menu>
          </div>

          <!-- Attach to Avatar Bone / World -->
          <div class="sc-vec-group">
            <div class="sc-vec-label">
              <span>Parent / Ownership</span>
              <span class="sc-track-meta">{{ formatParentLabel(sel) }}</span>
            </div>
            <div class="sc-action-grid sc-action-grid--3">
              <button
                type="button"
                class="ais-btn ais-btn--xs"
                [class.ais-btn--accent]="sel.parent.type === 'world'"
                [class.ais-btn--tonal]="sel.parent.type !== 'world'"
                (click)="workbench.attachSceneObject(sel.id, { type: 'world' }, { preserveWorldPose: true })"
              >
                World
              </button>
              <button
                type="button"
                class="ais-btn ais-btn--xs"
                [class.ais-btn--accent]="sel.parent.type === 'bone' && sel.parent.bone === 'rightHand'"
                [class.ais-btn--tonal]="!(sel.parent.type === 'bone' && sel.parent.bone === 'rightHand')"
                [disabled]="!state.model()"
                (click)="workbench.attachSceneObject(sel.id, { type: 'bone', bone: 'rightHand' }, { snapGripToBone: true, preserveWorldPose: false })"
              >
                R Hand
              </button>
              <button
                type="button"
                class="ais-btn ais-btn--xs"
                [class.ais-btn--accent]="sel.parent.type === 'bone' && sel.parent.bone === 'leftHand'"
                [class.ais-btn--tonal]="!(sel.parent.type === 'bone' && sel.parent.bone === 'leftHand')"
                [disabled]="!state.model()"
                (click)="workbench.attachSceneObject(sel.id, { type: 'bone', bone: 'leftHand' }, { snapGripToBone: true, preserveWorldPose: false })"
              >
                L Hand
              </button>
              @for (b of extraAttachBones; track b.bone) {
                <button
                  type="button"
                  class="ais-btn ais-btn--xs"
                  [class.ais-btn--accent]="sel.parent.type === 'bone' && sel.parent.bone === b.bone"
                  [class.ais-btn--tonal]="!(sel.parent.type === 'bone' && sel.parent.bone === b.bone)"
                  [disabled]="!state.model()"
                  (click)="workbench.attachSceneObject(sel.id, { type: 'bone', bone: b.bone }, { preserveWorldPose: true })"
                >
                  {{ b.short }}
                </button>
              }
            </div>
          </div>

          <div class="sc-sub-divider"></div>

          <!-- Transform Gizmo Mode + Numeric Scrubbers -->
          <div class="ais-segmented ais-segmented--full" role="radiogroup" aria-label="Transform gizmo mode">
            @for (gm of gizmoModes; track gm.id) {
              <button
                type="button"
                role="radio"
                class="ais-segmented__btn"
                [class.ais-segmented__btn--active]="state.sceneObjects().transformMode === gm.id"
                [attr.aria-checked]="state.sceneObjects().transformMode === gm.id"
                (click)="workbench.selectSceneObject(sel.id, gm.id)"
              >
                {{ gm.label }}
              </button>
            }
          </div>

          <div class="sc-vec-group">
            <div class="sc-vec-label">
              <span>Position (m)</span>
              <button
                type="button"
                class="ais-btn ais-btn--xs ais-btn--ghost"
                [disabled]="sel.locked"
                (click)="workbench.updateSceneObject(sel.id, { position: [0, 0, 0] })"
              >
                Zero
              </button>
            </div>
            <div class="sc-vec-row">
              @for (axis of axes; track axis.idx) {
                <label class="sc-num-field">
                  <span class="sc-num-field__axis">{{ axis.label }}</span>
                  <input
                    type="number"
                    step="0.05"
                    class="sc-num-field__input"
                    [disabled]="sel.locked"
                    [value]="roundNum(sel.position[axis.idx], 2)"
                    (change)="onTransformInput(sel, 'position', axis.idx, $event)"
                  />
                </label>
              }
            </div>
          </div>

          <div class="sc-vec-group">
            <div class="sc-vec-label">
              <span>Rotation (°)</span>
              <button
                type="button"
                class="ais-btn ais-btn--xs ais-btn--ghost"
                [disabled]="sel.locked"
                (click)="workbench.updateSceneObject(sel.id, { rotationDeg: [0, 0, 0] })"
              >
                Reset
              </button>
            </div>
            <div class="sc-vec-row">
              @for (axis of axes; track axis.idx) {
                <label class="sc-num-field">
                  <span class="sc-num-field__axis">{{ axis.label }}</span>
                  <input
                    type="number"
                    step="5"
                    class="sc-num-field__input"
                    [disabled]="sel.locked"
                    [value]="roundNum(sel.rotationDeg[axis.idx], 0)"
                    (change)="onTransformInput(sel, 'rotationDeg', axis.idx, $event)"
                  />
                </label>
              }
            </div>
          </div>

          <div class="sc-vec-group">
            <div class="sc-vec-label">
              <span>Scale (×)</span>
              <button
                type="button"
                class="ais-btn ais-btn--xs ais-btn--ghost"
                [disabled]="sel.locked"
                (click)="workbench.updateSceneObject(sel.id, { scale: [1, 1, 1] })"
              >
                1×
              </button>
            </div>
            <div class="sc-vec-row">
              @for (axis of axes; track axis.idx) {
                <label class="sc-num-field">
                  <span class="sc-num-field__axis">{{ axis.label }}</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.01"
                    class="sc-num-field__input"
                    [disabled]="sel.locked"
                    [value]="roundNum(sel.scale[axis.idx], 2)"
                    (change)="onTransformInput(sel, 'scale', axis.idx, $event)"
                  />
                </label>
              }
            </div>
          </div>

          <div class="sc-sub-divider"></div>

          <!-- Material Harmony & Environment Floor -->
          <div class="sc-vec-group">
            <span class="sc-vec-label">Material harmony</span>
            <div class="ais-segmented ais-segmented--full">
              @for (mode of materialModes; track mode.id) {
                <button
                  type="button"
                  class="ais-segmented__btn"
                  [class.ais-segmented__btn--active]="sel.materialMode === mode.id"
                  (click)="workbench.updateSceneObject(sel.id, { materialMode: mode.id })"
                >
                  {{ mode.label }}
                </button>
              }
            </div>
          </div>

          @if (sel.role === 'environment') {
            <div class="ais-row-between">
              <span class="sc-vec-label">Hide default studio floor</span>
              <mat-slide-toggle
                class="ais-toggle"
                [hideIcon]="true"
                aria-label="Hide default studio floor"
                [checked]="sel.hideStudioFloor"
                (change)="workbench.updateSceneObject(sel.id, { hideStudioFloor: $event.checked })"
              />
            </div>
          }

          @if (sel.embeddedClips.length > 0) {
            <div class="sc-vec-group">
              <span class="sc-vec-label">Embedded clip</span>
              <select
                class="sc-select"
                aria-label="Embedded animation clip"
                [value]="sel.activeEmbeddedClip ?? ''"
                (change)="onEmbeddedClipChange(sel.id, $event)"
              >
                <option value="">None (static)</option>
                @for (clipName of sel.embeddedClips; track clipName) {
                  <option [value]="clipName">{{ clipName }}</option>
                }
              </select>
            </div>
          }

          <button
            type="button"
            class="ais-btn ais-btn--sm ais-btn--outlined ais-btn--block"
            title="Swap mesh geometry while preserving anchors, transform, and keyframes"
            (click)="workbench.openReplaceMeshPicker(sel.id)"
          >
            <span class="material-symbols-outlined icon-sm">swap_horiz</span>
            <span>Replace mesh (keep anchors &amp; keys)</span>
          </button>

          <div class="sc-sub-divider"></div>

          <!-- Animation & Handoffs -->
          <div class="sc-vec-group">
            <div class="sc-vec-label">
              <span>Animation &amp; handoffs</span>
              <span class="sc-track-meta">{{ formatTrackSummary(sel) }}</span>
            </div>
            <div class="sc-action-grid">
              <button
                type="button"
                class="ais-btn ais-btn--xs ais-btn--tonal"
                (click)="workbench.stampObjectTransformKeyframe(sel.id)"
              >
                <span class="material-symbols-outlined icon-sm">add_diamond</span>
                <span>Stamp key</span>
              </button>
              <button
                type="button"
                class="ais-btn ais-btn--xs ais-btn--tonal"
                [disabled]="!state.model()"
                (click)="workbench.recordObjectOwnershipHandoff(sel.id, { type: 'bone', bone: 'rightHand' }, 'Grab R Hand', true)"
              >
                <span>Grab → R</span>
              </button>
              <button
                type="button"
                class="ais-btn ais-btn--xs ais-btn--tonal"
                [disabled]="!state.model()"
                (click)="workbench.recordObjectOwnershipHandoff(sel.id, { type: 'bone', bone: 'leftHand' }, 'Pass L Hand', true)"
              >
                <span>Pass → L</span>
              </button>
              <button
                type="button"
                class="ais-btn ais-btn--xs ais-btn--tonal"
                (click)="workbench.recordObjectOwnershipHandoff(sel.id, { type: 'world' }, 'Release', false)"
              >
                <span>Release</span>
              </button>
            </div>

            @if (sel.anchors.length > 0 && state.model()) {
              <div class="sc-action-grid">
                <button
                  type="button"
                  class="ais-btn ais-btn--xs ais-btn--outlined"
                  title="Pin right hand to this object's primary anchor during playback (Reverse IK)"
                  (click)="workbench.addReverseIkBinding(sel.id, 'rightHand', sel.anchors[0].id)"
                >
                  <span>Pin R Hand (IK)</span>
                </button>
                <button
                  type="button"
                  class="ais-btn ais-btn--xs ais-btn--outlined"
                  title="Pin left hand to this object's primary anchor during playback (Reverse IK)"
                  (click)="workbench.addReverseIkBinding(sel.id, 'leftHand', sel.anchors[0].id)"
                >
                  <span>Pin L Hand (IK)</span>
                </button>
              </div>
            }

            @if (hasAnyTrack(sel)) {
              <button
                type="button"
                class="ais-btn ais-btn--xs ais-btn--ghost"
                (click)="workbench.setSceneObjectAnimation(sel.id, { clearTrack: true })"
              >
                Clear object track
              </button>
            }
          </div>

          <!-- Sculpt Pose Helpers -->
          @if (state.model()) {
            <div class="sc-sub-divider"></div>
            <div class="sc-vec-group">
              <span class="sc-vec-label">Pose avatar to object</span>
              <div class="sc-action-grid sc-action-grid--3">
                @if (hasAnchorKind(sel, 'seat')) {
                  <button
                    type="button"
                    class="ais-btn ais-btn--xs ais-btn--accent"
                    (click)="workbench.sculptSnapToObject(sel.id, 'sit')"
                  >
                    Sit
                  </button>
                }
                @if (hasAnchorKind(sel, 'step') || hasAnchorKind(sel, 'surface')) {
                  <button
                    type="button"
                    class="ais-btn ais-btn--xs ais-btn--accent"
                    (click)="workbench.sculptSnapToObject(sel.id, 'stand')"
                  >
                    Stand on
                  </button>
                }
                <button
                  type="button"
                  class="ais-btn ais-btn--xs ais-btn--accent"
                  (click)="workbench.sculptSnapToObject(sel.id, 'reach', 'rightHand')"
                >
                  Reach R
                </button>
                <button
                  type="button"
                  class="ais-btn ais-btn--xs ais-btn--tonal"
                  (click)="workbench.sculptSnapToObject(sel.id, 'reach', 'leftHand')"
                >
                  Reach L
                </button>
              </div>
            </div>
          }
        </section>
      }
    </div>
  `,
})
export class SceneTabComponent {
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);

  protected readonly roleOptions = ROLE_OPTIONS;
  protected readonly extraAttachBones = ATTACH_BONES.slice(2);
  protected readonly gizmoModes = [
    { id: 'translate' as const, label: 'Move' },
    { id: 'rotate' as const, label: 'Rotate' },
    { id: 'scale' as const, label: 'Scale' },
  ];
  protected readonly materialModes: ReadonlyArray<{ id: SceneObjectMaterialMode; label: string }> = [
    { id: 'original', label: 'Original PBR' },
    { id: 'toon', label: 'Studio Toon' },
  ];
  protected readonly axes = [
    { idx: 0 as const, label: 'X' },
    { idx: 1 as const, label: 'Y' },
    { idx: 2 as const, label: 'Z' },
  ];

  readonly objects = computed(() => this.state.sceneObjects().objects);
  readonly selectedId = computed(() => this.state.sceneObjects().selectedObjectId);

  readonly selectedObject = computed<SceneObjectSummary | null>(() => {
    const id = this.selectedId();
    if (!id) return null;
    return this.objects().find((o) => o.id === id) ?? null;
  });

  readonly attachedObjects = computed(() =>
    this.objects().filter((o) => o.parent.type === 'bone'),
  );

  readonly environmentObjects = computed(() =>
    this.objects().filter((o) => o.parent.type !== 'bone' && o.role === 'environment'),
  );

  readonly stageObjects = computed(() =>
    this.objects().filter((o) => o.parent.type !== 'bone' && o.role !== 'environment'),
  );

  readonly otherSurfaces = computed(() => {
    const selId = this.selectedId();
    return this.objects().filter(
      (o) =>
        o.id !== selId &&
        (o.surfaces.length > 0 || o.role === 'surface' || o.role === 'environment'),
    );
  });

  formatObjectMeta(obj: SceneObjectSummary): string {
    const parts: string[] = [obj.role];
    if (obj.parent.type === 'bone') {
      parts.push(obj.parent.bone);
    }
    const tris =
      obj.triangleCount >= 1000
        ? `${(obj.triangleCount / 1000).toFixed(1)}k`
        : `${obj.triangleCount}`;
    parts.push(`${tris} tris`);
    const maxDim = Math.max(obj.worldSizeM[0], obj.worldSizeM[1], obj.worldSizeM[2]);
    parts.push(`${maxDim.toFixed(2)}m`);
    return parts.join(' · ');
  }

  formatParentLabel(obj: SceneObjectSummary): string {
    if (obj.parent.type === 'world') return 'World';
    if (obj.parent.type === 'bone') return `Bone: ${obj.parent.bone}`;
    const target = this.objects().find((o) => o.id === (obj.parent.type === 'object' ? obj.parent.objectId : ''));
    return target ? `On ${target.name}` : 'Object';
  }

  formatTrackSummary(obj: SceneObjectSummary): string {
    const track = obj.track;
    const k = track.transformKeyframes.length;
    const h = track.ownershipKeyframes.length;
    const r = track.reverseIkBindings.length;
    if (k + h + r === 0) return 'Static';
    const parts: string[] = [];
    if (k > 0) parts.push(`${k} key${k === 1 ? '' : 's'}`);
    if (h > 0) parts.push(`${h} handoff${h === 1 ? '' : 's'}`);
    if (r > 0) parts.push(`${r} IK`);
    return parts.join(' · ');
  }

  hasAnyTrack(obj: SceneObjectSummary): boolean {
    const t = obj.track;
    return (
      t.transformKeyframes.length > 0 ||
      t.ownershipKeyframes.length > 0 ||
      t.reverseIkBindings.length > 0
    );
  }

  hasAnchorKind(obj: SceneObjectSummary, kind: string): boolean {
    return obj.anchors.some((a) => a.kind === kind);
  }

  roundNum(val: number, decimals: number): number {
    const factor = 10 ** decimals;
    return Math.round(val * factor) / factor;
  }

  onRename(objectId: string, e: Event): void {
    const next = (e.target as HTMLInputElement).value.trim();
    if (next) {
      this.workbench.updateSceneObject(objectId, { name: next });
    }
  }

  onTransformInput(
    obj: SceneObjectSummary,
    field: 'position' | 'rotationDeg' | 'scale',
    idx: 0 | 1 | 2,
    e: Event,
  ): void {
    const raw = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(raw)) return;
    const vec: [number, number, number] = [...obj[field]];
    vec[idx] = field === 'scale' ? Math.max(0.01, raw) : raw;
    this.workbench.updateSceneObject(obj.id, { [field]: vec });
  }

  applyScaleFix(obj: SceneObjectSummary, factor: number): void {
    const s = obj.scale;
    this.workbench.updateSceneObject(obj.id, {
      scale: [
        Number((s[0] * factor).toFixed(4)),
        Number((s[1] * factor).toFixed(4)),
        Number((s[2] * factor).toFixed(4)),
      ],
    });
  }

  onEmbeddedClipChange(objectId: string, e: Event): void {
    const val = (e.target as HTMLSelectElement).value;
    this.workbench.updateSceneObject(objectId, {
      activeEmbeddedClip: val || null,
    });
  }
}
