import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
} from '@angular/core';
import type { WardrobeItem, WardrobeMeshGroup } from '../../../core';
import { BenchStateService } from '../../services/bench-state.service';
import { BenchWorkbenchService } from '../../services/bench-workbench.service';

type BusyAction = 'saveVrm' | 'exportVrm' | 'extractGlb' | null;

@Component({
  selector: 'app-wardrobe-section',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (state.wardrobe().items.length === 0) {
      <p class="empty-msg">No mesh pieces found on this model.</p>
    } @else {
      <div class="wardrobe-root">
        <div class="outliner ais-scroll">
          @for (group of wearableGroups(); track group.id) {
            @if (group.itemIds.length <= 1) {
              @if (singleItemOf(group); as item) {
                <div
                  class="item-row"
                  [class.item-row--selected]="isSelected(item.id) || isSelected(group.id)"
                  [class.item-row--hidden]="!item.visible"
                  (mouseenter)="workbench.hoverWardrobeTarget(item.id)"
                  (mouseleave)="workbench.hoverWardrobeTarget(null)"
                >
                  <button
                    type="button"
                    class="item-select"
                    (click)="onSelectClick($event, item.id)"
                  >
                    <span class="item-label truncate" [title]="item.label">{{ item.label }}</span>
                    @if (item.visible && item.hiddenPieceCount > 0) {
                      <span
                        class="partial-tag mono"
                        [title]="item.hiddenPieceCount + ' piece(s) hidden'"
                      >
                        −{{ item.hiddenPieceCount }}
                      </span>
                    }
                  </button>
                  <button
                    type="button"
                    class="ais-icon-btn ais-icon-btn--sm eye-btn"
                    [class.eye-btn--off]="!item.visible"
                    (click)="toggleVisible($event, [item.id], !item.visible)"
                    [attr.aria-label]="item.visible ? 'Hide ' + item.label : 'Show ' + item.label"
                    [title]="item.visible ? 'Hide ' + item.label : 'Show ' + item.label"
                  >
                    <span class="material-symbols-outlined icon-sm">
                      {{ item.visible ? 'visibility' : 'visibility_off' }}
                    </span>
                  </button>
                </div>
              }
            } @else {
              <div class="group-block">
                <div
                  class="item-row item-row--group"
                  [class.item-row--selected]="isSelected(group.id)"
                  [class.item-row--hidden]="group.visibility === 'hidden'"
                  (mouseenter)="workbench.hoverWardrobeTarget(group.id)"
                  (mouseleave)="workbench.hoverWardrobeTarget(null)"
                >
                  <button
                    type="button"
                    class="ais-icon-btn ais-icon-btn--sm chev-btn"
                    (click)="toggleGroup($event, group.id)"
                    [attr.aria-expanded]="isGroupExpanded(group.id)"
                    [attr.aria-label]="
                      (isGroupExpanded(group.id) ? 'Collapse ' : 'Expand ') + group.label
                    "
                  >
                    <span class="material-symbols-outlined icon-sm">
                      {{ isGroupExpanded(group.id) ? 'expand_more' : 'chevron_right' }}
                    </span>
                  </button>
                  <button
                    type="button"
                    class="item-select"
                    (click)="onSelectClick($event, group.id)"
                  >
                    <span class="item-label truncate" [title]="group.label">{{ group.label }}</span>
                    <span class="count-tag mono">{{ group.itemIds.length }}</span>
                    @if (group.visibility === 'partial') {
                      <span class="partial-dot" title="Some materials hidden"></span>
                    }
                  </button>
                  <button
                    type="button"
                    class="ais-icon-btn ais-icon-btn--sm eye-btn"
                    [class.eye-btn--off]="group.visibility === 'hidden'"
                    (click)="toggleVisible($event, [group.id], group.visibility === 'hidden')"
                    [attr.aria-label]="
                      group.visibility === 'hidden' ? 'Show ' + group.label : 'Hide ' + group.label
                    "
                    [title]="
                      group.visibility === 'hidden'
                        ? 'Show all of ' + group.label
                        : 'Hide all of ' + group.label
                    "
                  >
                    <span class="material-symbols-outlined icon-sm">
                      {{ group.visibility === 'hidden' ? 'visibility_off' : 'visibility' }}
                    </span>
                  </button>
                </div>

                @if (isGroupExpanded(group.id)) {
                  <div class="group-children">
                    @for (child of childItemsOf(group); track child.id) {
                      <div
                        class="item-row item-row--child"
                        [class.item-row--selected]="isSelected(child.id)"
                        [class.item-row--hidden]="!child.visible"
                        (mouseenter)="workbench.hoverWardrobeTarget(child.id)"
                        (mouseleave)="workbench.hoverWardrobeTarget(null)"
                      >
                        <button
                          type="button"
                          class="item-select"
                          (click)="onSelectClick($event, child.id)"
                        >
                          <span class="item-label item-label--child truncate" [title]="child.label">
                            {{ child.label }}
                          </span>
                          @if (child.visible && child.hiddenPieceCount > 0) {
                            <span
                              class="partial-tag mono"
                              [title]="child.hiddenPieceCount + ' piece(s) hidden'"
                            >
                              −{{ child.hiddenPieceCount }}
                            </span>
                          }
                        </button>
                        <button
                          type="button"
                          class="ais-icon-btn ais-icon-btn--sm eye-btn"
                          [class.eye-btn--off]="!child.visible"
                          (click)="toggleVisible($event, [child.id], !child.visible)"
                          [attr.aria-label]="
                            child.visible ? 'Hide ' + child.label : 'Show ' + child.label
                          "
                          [title]="child.visible ? 'Hide ' + child.label : 'Show ' + child.label"
                        >
                          <span class="material-symbols-outlined icon-sm">
                            {{ child.visible ? 'visibility' : 'visibility_off' }}
                          </span>
                        </button>
                      </div>
                    }
                  </div>
                }
              </div>
            }
          }

          @if (wearableGroups().length > 0 && baseAnatomyGroups().length > 0) {
            <div class="base-divider">
              <span class="ais-section-eyebrow">Base mesh</span>
              <span class="base-divider__line"></span>
            </div>
          }

          @for (group of baseAnatomyGroups(); track group.id) {
            @if (group.itemIds.length <= 1) {
              @if (singleItemOf(group); as item) {
                <div
                  class="item-row"
                  [class.item-row--selected]="isSelected(item.id) || isSelected(group.id)"
                  [class.item-row--hidden]="!item.visible"
                  (mouseenter)="workbench.hoverWardrobeTarget(item.id)"
                  (mouseleave)="workbench.hoverWardrobeTarget(null)"
                >
                  <button
                    type="button"
                    class="item-select"
                    (click)="onSelectClick($event, item.id)"
                  >
                    <span class="item-label truncate" [title]="item.label">{{ item.label }}</span>
                    @if (item.visible && item.hiddenPieceCount > 0) {
                      <span
                        class="partial-tag mono"
                        [title]="item.hiddenPieceCount + ' piece(s) hidden'"
                      >
                        −{{ item.hiddenPieceCount }}
                      </span>
                    }
                  </button>
                  <button
                    type="button"
                    class="ais-icon-btn ais-icon-btn--sm eye-btn"
                    [class.eye-btn--off]="!item.visible"
                    (click)="toggleVisible($event, [item.id], !item.visible)"
                    [attr.aria-label]="item.visible ? 'Hide ' + item.label : 'Show ' + item.label"
                    [title]="item.visible ? 'Hide ' + item.label : 'Show ' + item.label"
                  >
                    <span class="material-symbols-outlined icon-sm">
                      {{ item.visible ? 'visibility' : 'visibility_off' }}
                    </span>
                  </button>
                </div>
              }
            } @else {
              <div class="group-block">
                <div
                  class="item-row item-row--group"
                  [class.item-row--selected]="isSelected(group.id)"
                  [class.item-row--hidden]="group.visibility === 'hidden'"
                  (mouseenter)="workbench.hoverWardrobeTarget(group.id)"
                  (mouseleave)="workbench.hoverWardrobeTarget(null)"
                >
                  <button
                    type="button"
                    class="ais-icon-btn ais-icon-btn--sm chev-btn"
                    (click)="toggleGroup($event, group.id)"
                    [attr.aria-expanded]="isGroupExpanded(group.id)"
                    [attr.aria-label]="
                      (isGroupExpanded(group.id) ? 'Collapse ' : 'Expand ') + group.label
                    "
                  >
                    <span class="material-symbols-outlined icon-sm">
                      {{ isGroupExpanded(group.id) ? 'expand_more' : 'chevron_right' }}
                    </span>
                  </button>
                  <button
                    type="button"
                    class="item-select"
                    (click)="onSelectClick($event, group.id)"
                  >
                    <span class="item-label truncate" [title]="group.label">{{ group.label }}</span>
                    <span class="count-tag mono">{{ group.itemIds.length }}</span>
                    @if (group.visibility === 'partial') {
                      <span class="partial-dot" title="Some materials hidden"></span>
                    }
                  </button>
                  <button
                    type="button"
                    class="ais-icon-btn ais-icon-btn--sm eye-btn"
                    [class.eye-btn--off]="group.visibility === 'hidden'"
                    (click)="toggleVisible($event, [group.id], group.visibility === 'hidden')"
                    [attr.aria-label]="
                      group.visibility === 'hidden' ? 'Show ' + group.label : 'Hide ' + group.label
                    "
                    [title]="
                      group.visibility === 'hidden'
                        ? 'Show all of ' + group.label
                        : 'Hide all of ' + group.label
                    "
                  >
                    <span class="material-symbols-outlined icon-sm">
                      {{ group.visibility === 'hidden' ? 'visibility_off' : 'visibility' }}
                    </span>
                  </button>
                </div>

                @if (isGroupExpanded(group.id)) {
                  <div class="group-children">
                    @for (child of childItemsOf(group); track child.id) {
                      <div
                        class="item-row item-row--child"
                        [class.item-row--selected]="isSelected(child.id)"
                        [class.item-row--hidden]="!child.visible"
                        (mouseenter)="workbench.hoverWardrobeTarget(child.id)"
                        (mouseleave)="workbench.hoverWardrobeTarget(null)"
                      >
                        <button
                          type="button"
                          class="item-select"
                          (click)="onSelectClick($event, child.id)"
                        >
                          <span class="item-label item-label--child truncate" [title]="child.label">
                            {{ child.label }}
                          </span>
                          @if (child.visible && child.hiddenPieceCount > 0) {
                            <span
                              class="partial-tag mono"
                              [title]="child.hiddenPieceCount + ' piece(s) hidden'"
                            >
                              −{{ child.hiddenPieceCount }}
                            </span>
                          }
                        </button>
                        <button
                          type="button"
                          class="ais-icon-btn ais-icon-btn--sm eye-btn"
                          [class.eye-btn--off]="!child.visible"
                          (click)="toggleVisible($event, [child.id], !child.visible)"
                          [attr.aria-label]="
                            child.visible ? 'Hide ' + child.label : 'Show ' + child.label
                          "
                          [title]="child.visible ? 'Hide ' + child.label : 'Show ' + child.label"
                        >
                          <span class="material-symbols-outlined icon-sm">
                            {{ child.visible ? 'visibility' : 'visibility_off' }}
                          </span>
                        </button>
                      </div>
                    }
                  </div>
                }
              </div>
            }
          }
        </div>

        @if (selectionInfo(); as sel) {
          <div class="selection-bar">
            <div class="ais-row-between">
              <div class="selection-meta">
                <span class="selection-label truncate" [title]="sel.label">{{ sel.label }}</span>
                <span class="selection-kind mono">{{ sel.anyRigged ? 'Rigged' : 'Rigid' }}</span>
              </div>
              <button
                type="button"
                class="ais-icon-btn ais-icon-btn--sm"
                (click)="state.store.setWardrobeSelectedIds([])"
                aria-label="Clear selection"
                title="Clear selection"
              >
                <span class="material-symbols-outlined icon-sm">close</span>
              </button>
            </div>
            <div class="selection-actions">
              <button
                type="button"
                class="ais-btn ais-btn--sm ais-btn--tonal"
                (click)="
                  workbench.setWardrobeTargetsVisible(state.wardrobeSelectedIds(), !sel.anyVisible)
                "
              >
                <span class="material-symbols-outlined icon-sm">
                  {{ sel.anyVisible ? 'visibility_off' : 'visibility' }}
                </span>
                <span>{{ sel.anyVisible ? 'Hide' : 'Show' }}</span>
              </button>

              <button
                type="button"
                class="ais-btn ais-btn--sm"
                [class.ais-btn--primary]="sel.isSoloingThis"
                [class.ais-btn--tonal]="!sel.isSoloingThis"
                [attr.aria-pressed]="sel.isSoloingThis"
                (click)="
                  workbench.soloWardrobeTargets(
                    sel.isSoloingThis ? null : state.wardrobeSelectedIds()
                  )
                "
              >
                <span>Solo</span>
              </button>

              <button
                type="button"
                class="ais-btn ais-btn--sm ais-btn--tonal"
                (click)="workbench.focusWardrobeTargets(state.wardrobeSelectedIds())"
              >
                <span class="material-symbols-outlined icon-sm">my_location</span>
                <span>Focus</span>
              </button>
            </div>
          </div>
        }

        @if (hasHidden() || state.wardrobe().canUndo) {
          <div class="hidden-shelf">
            <div class="hidden-shelf__header">
              @if (hasHidden()) {
                <button
                  type="button"
                  class="hidden-toggle"
                  (click)="hiddenShelfOpen.set(!hiddenShelfOpen())"
                  [attr.aria-expanded]="hiddenShelfOpen()"
                >
                  <span class="material-symbols-outlined icon-sm">
                    {{ hiddenShelfOpen() ? 'expand_more' : 'chevron_right' }}
                  </span>
                  <span class="mono">{{ state.wardrobe().hiddenCount }} hidden</span>
                </button>
              } @else {
                <span class="all-vis mono">All visible</span>
              }

              <div class="ais-row">
                @if (state.wardrobe().canUndo) {
                  <button
                    type="button"
                    class="ais-btn ais-btn--xs ais-btn--ghost"
                    (click)="workbench.undoWardrobe()"
                    title="Undo last visibility change"
                  >
                    <span class="material-symbols-outlined icon-sm">undo</span>
                    <span>Undo</span>
                  </button>
                }
                @if (hasHidden()) {
                  <button
                    type="button"
                    class="ais-btn ais-btn--xs ais-btn--tonal"
                    (click)="workbench.resetWardrobe()"
                    title="Show all hidden pieces"
                  >
                    <span class="material-symbols-outlined icon-sm">restart_alt</span>
                    <span>Show all</span>
                  </button>
                }
              </div>
            </div>

            @if (hasHidden() && hiddenShelfOpen() && hiddenEntries().length > 0) {
              <div class="hidden-shelf__list ais-scroll">
                @for (entry of hiddenEntries(); track entry.id) {
                  <div class="hidden-entry">
                    <span class="truncate hidden-entry__label" [title]="entry.label">
                      {{ entry.label }}
                    </span>
                    <button
                      type="button"
                      class="ais-link restore-link"
                      (click)="workbench.setWardrobeTargetsVisible([entry.id], true)"
                    >
                      Restore
                    </button>
                  </div>
                }
              </div>
            }
          </div>
        }

        <div class="export-footer">
          <button
            type="button"
            class="ais-btn ais-btn--sm ais-btn--block"
            [class.ais-btn--primary]="state.wardrobeSelectedIds().length > 0"
            [class.ais-btn--tonal]="state.wardrobeSelectedIds().length === 0"
            [disabled]="
              busy() !== null ||
              (state.wardrobeSelectedIds().length === 0 && visibleItemsCount() === 0)
            "
            (click)="onExtractGlb()"
            [title]="
              state.wardrobeSelectedIds().length > 0
                ? 'Extract selected garment/mesh as a rigged .glb'
                : 'Extract all currently visible meshes as a single .glb'
            "
          >
            <span class="material-symbols-outlined icon-sm" [class.spin]="busy() === 'extractGlb'">
              {{ busy() === 'extractGlb' ? 'progress_activity' : 'deployed_code' }}
            </span>
            <span>
              @if (state.wardrobeSelectedIds().length > 0) {
                Extract selected .glb{{
                  state.wardrobeSelectedIds().length > 1
                    ? ' (' + state.wardrobeSelectedIds().length + ')'
                    : ''
                }}
              } @else {
                Extract visible .glb
              }
            </span>
          </button>

          <div class="export-grid">
            <button
              type="button"
              class="ais-btn ais-btn--sm"
              [class.ais-btn--primary]="hasHidden()"
              [class.ais-btn--tonal]="!hasHidden()"
              [disabled]="!hasHidden() || busy() !== null"
              (click)="onSaveStrippedVrm()"
              [title]="
                hasHidden()
                  ? 'Save a new stripped .vrm copy to your library (removes hidden meshes and orphaned spring bones)'
                  : 'Hide one or more items first to strip them from a new .vrm'
              "
            >
              <span class="material-symbols-outlined icon-sm" [class.spin]="busy() === 'saveVrm'">
                {{ busy() === 'saveVrm' ? 'progress_activity' : 'content_copy' }}
              </span>
              <span>Save .vrm copy</span>
            </button>

            <button
              type="button"
              class="ais-btn ais-btn--sm ais-btn--tonal"
              [disabled]="!hasHidden() || busy() !== null"
              (click)="onExportStrippedVrm()"
              [title]="
                hasHidden()
                  ? 'Download a stripped .vrm file with hidden meshes removed'
                  : 'Hide one or more items first to export a stripped .vrm'
              "
            >
              <span class="material-symbols-outlined icon-sm" [class.spin]="busy() === 'exportVrm'">
                {{ busy() === 'exportVrm' ? 'progress_activity' : 'download' }}
              </span>
              <span>Export .vrm</span>
            </button>
          </div>

          @if (error(); as err) {
            <div role="alert" class="ais-notice ais-notice--error err-row">
              <span>{{ err }}</span>
              <button
                type="button"
                class="ais-icon-btn ais-icon-btn--sm"
                (click)="error.set(null)"
                aria-label="Dismiss error"
              >
                <span class="material-symbols-outlined icon-sm">close</span>
              </button>
            </div>
          }
        </div>
      </div>
    }
  `,
  styles: `
    .empty-msg {
      margin: 0;
      padding: 10px 12px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--v4-border-subtle);
      background: var(--v4-bg-subtle);
      font-size: 12px;
      color: var(--v4-text-secondary);
    }

    .wardrobe-root {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .outliner {
      max-height: 260px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding-right: 2px;
    }

    .group-block {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .group-children {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-left: 12px;
      padding-left: 10px;
      border-left: 1px solid var(--v4-border-subtle);
    }

    .item-row {
      display: flex;
      align-items: center;
      gap: 4px;
      min-height: 32px;
      padding: 0 4px 0 8px;
      border-radius: var(--glass-radius-control);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
      transition: border-color var(--duration-fast) var(--ease-v4-out),
                  background-color var(--duration-fast) var(--ease-v4-out);
    }

    .item-row--group {
      padding-left: 2px;
    }

    .item-row--child {
      min-height: 28px;
      background: var(--glass-recessed-bg);
    }

    .item-row:hover {
      background: var(--glass-interactive-hover);
      border-color: var(--glass-rim-strong);
    }

    .item-row--selected {
      border-color: var(--glass-rim-active);
      background: var(--glass-active-bg);
      box-shadow: var(--glass-shadow-active);
    }

    .item-row--hidden {
      opacity: 0.62;
      background: var(--glass-recessed-bg);
    }

    .item-select {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 1 1 auto;
      min-width: 0;
      min-height: 28px;
      padding: 0;
      border: 0;
      background: transparent;
      text-align: left;
      cursor: pointer;
    }

    .item-label {
      font-size: 12px;
      font-weight: 500;
      color: var(--v4-text-primary);
    }

    .item-label--child {
      font-size: 11px;
      font-weight: 400;
    }

    .item-row--selected .item-label {
      font-weight: 600;
      color: var(--v4-text-link);
    }

    .item-row--hidden .item-label {
      color: var(--v4-text-secondary);
      text-decoration: line-through;
    }

    .count-tag {
      font-size: 10px;
      color: var(--v4-text-secondary);
      flex-shrink: 0;
    }

    .partial-tag {
      font-size: 10px;
      color: var(--v4-text-link);
      flex-shrink: 0;
    }

    .partial-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--v4-text-link);
      flex-shrink: 0;
    }

    .chev-btn {
      width: 24px;
      height: 24px;
    }

    .eye-btn {
      color: var(--v4-text-primary);
    }

    .eye-btn--off {
      color: var(--v4-text-secondary);
    }

    .base-divider {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 0 2px;
    }

    .base-divider__line {
      flex: 1;
      height: 1px;
      background: var(--v4-border-subtle);
    }

    .selection-bar {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--v4-text-link);
      background: var(--color-v3-button-container-accent);
    }

    .selection-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }

    .selection-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--v4-text-link);
    }

    .selection-kind {
      font-size: 10px;
      color: var(--v4-text-secondary);
      flex-shrink: 0;
    }

    .selection-actions {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
    }

    .hidden-shelf {
      border-radius: var(--glass-radius-control);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
    }

    .hidden-shelf__header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 6px 8px;
    }

    .hidden-toggle {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      min-height: 26px;
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--v4-text-primary);
      font-size: 11px;
      font-weight: 500;
      cursor: pointer;
    }

    .all-vis {
      font-size: 11px;
      color: var(--v4-text-secondary);
      padding-left: 4px;
    }

    .hidden-shelf__list {
      max-height: 120px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 6px 8px;
      border-top: 1px solid var(--v4-border-subtle);
    }

    .hidden-entry {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
    }

    .hidden-entry__label {
      color: var(--v4-text-secondary);
    }

    .restore-link {
      font-size: 11px;
      font-weight: 500;
      flex-shrink: 0;
    }

    .export-footer {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 8px;
      border-radius: var(--glass-radius-control);
      border: 1px solid var(--glass-rim-outer);
      background: var(--glass-recessed-bg);
    }

    .export-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }

    .err-row {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
    }

    .spin {
      animation: wardrobe-spin 1s linear infinite;
    }

    @keyframes wardrobe-spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    @media (max-width: 767px) {
      .item-row {
        min-height: 42px;
      }
      .item-row--child {
        min-height: 38px;
      }
    }
  `,
})
export class WardrobeSectionComponent {
  readonly state = inject(BenchStateService);
  readonly workbench = inject(BenchWorkbenchService);
  private readonly destroyRef = inject(DestroyRef);

  readonly expandedGroups = signal<Record<string, boolean>>({});
  readonly hiddenShelfOpen = signal(false);
  readonly busy = signal<BusyAction>(null);
  readonly error = signal<string | null>(null);

  readonly itemMap = computed(() => {
    const map = new Map<string, WardrobeItem>();
    for (const item of this.state.wardrobe().items) {
      map.set(item.id, item);
    }
    return map;
  });

  readonly groupMap = computed(() => {
    const map = new Map<string, WardrobeMeshGroup>();
    for (const group of this.state.wardrobe().groups) {
      map.set(group.id, group);
    }
    return map;
  });

  readonly selectedSet = computed(() => new Set(this.state.wardrobeSelectedIds()));

  readonly wearableGroups = computed(() =>
    this.state.wardrobe().groups.filter((g) => !g.isBaseAnatomy),
  );

  readonly baseAnatomyGroups = computed(() =>
    this.state.wardrobe().groups.filter((g) => g.isBaseAnatomy),
  );

  readonly hasHidden = computed(() => this.state.wardrobe().hiddenCount > 0);
  readonly visibleItemsCount = computed(
    () => this.state.wardrobe().items.filter((i) => i.visible).length,
  );

  readonly selectionInfo = computed(() => {
    const selected = this.state.wardrobeSelectedIds();
    if (selected.length === 0) return null;

    const gMap = this.groupMap();
    const iMap = this.itemMap();
    const wardrobe = this.state.wardrobe();

    let anyVisible = false;
    let anyRigged = false;
    let singleLabel = '';

    for (const id of selected) {
      const group = gMap.get(id);
      if (group) {
        if (group.visibility !== 'hidden') anyVisible = true;
        if (group.rigged) anyRigged = true;
        if (selected.length === 1) {
          singleLabel =
            group.itemIds.length > 1 ? `${group.label} (${group.itemIds.length})` : group.label;
        }
        continue;
      }
      const item = iMap.get(id);
      if (item) {
        if (item.visible) anyVisible = true;
        if (item.rigged) anyRigged = true;
        if (selected.length === 1) singleLabel = item.label;
        continue;
      }
      const pieceMarker = id.indexOf('::piece_');
      if (pieceMarker >= 0) {
        const parentId = id.slice(0, pieceMarker);
        const pieceIdx = Number.parseInt(id.slice(pieceMarker + 8), 10);
        const parent = iMap.get(parentId);
        const isHidden = wardrobe.hiddenPieces.some((p) => p.id === id);
        if (!isHidden && parent?.visible !== false) anyVisible = true;
        if (parent?.rigged) anyRigged = true;
        if (selected.length === 1) {
          singleLabel = parent
            ? `${parent.label} · Piece ${Number.isFinite(pieceIdx) ? pieceIdx + 1 : ''}`.trim()
            : 'Selected piece';
        }
      }
    }

    const label =
      selected.length === 1 ? singleLabel || '1 selected' : `${selected.length} selected`;

    const soloIds = wardrobe.soloIds;
    const isSoloingThis =
      Boolean(soloIds) &&
      soloIds!.length > 0 &&
      soloIds!.length === selected.length &&
      selected.every((id) => soloIds!.includes(id));

    return { label, anyVisible, anyRigged, isSoloingThis };
  });

  readonly hiddenEntries = computed(() => {
    const wardrobe = this.state.wardrobe();
    const entries: Array<{ id: string; label: string }> = [];
    const coveredItemIds = new Set<string>();

    for (const group of wardrobe.groups) {
      if (group.visibility === 'hidden' && group.itemIds.length > 1) {
        entries.push({ id: group.id, label: `${group.label} (${group.itemIds.length})` });
        for (const iid of group.itemIds) coveredItemIds.add(iid);
      }
    }
    for (const item of wardrobe.items) {
      if (!item.visible && !coveredItemIds.has(item.id)) {
        entries.push({ id: item.id, label: item.label });
      }
    }
    for (const piece of wardrobe.hiddenPieces) {
      if (!coveredItemIds.has(piece.parentItemId)) {
        entries.push({ id: piece.id, label: piece.label });
      }
    }
    return entries;
  });

  constructor() {
    effect(() => {
      const groups = this.state.wardrobe().groups;
      this.expandedGroups.update((prev) => {
        const next: Record<string, boolean> = {};
        for (const group of groups) {
          if (group.itemIds.length > 1) {
            next[group.id] = prev[group.id] !== undefined ? prev[group.id] : group.autoExpand;
          }
        }
        return next;
      });
    });

    effect(() => {
      const selected = this.state.wardrobeSelectedIds();
      if (selected.length === 0) return;
      const iMap = this.itemMap();
      const gMap = this.groupMap();
      const toExpand: string[] = [];
      for (const id of selected) {
        const item = iMap.get(id);
        if (item) {
          const group = gMap.get(item.groupId);
          if (group && group.itemIds.length > 1) toExpand.push(group.id);
        }
      }
      if (toExpand.length > 0) {
        this.expandedGroups.update((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const gid of toExpand) {
            if (!next[gid]) {
              next[gid] = true;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
    });

    effect(() => {
      if (this.state.wardrobe().hiddenCount === 0) {
        this.hiddenShelfOpen.set(false);
      }
    });

    this.destroyRef.onDestroy(() => {
      this.workbench.hoverWardrobeTarget(null);
    });
  }

  singleItemOf(group: WardrobeMeshGroup): WardrobeItem | null {
    return this.itemMap().get(group.itemIds[0]) ?? null;
  }

  childItemsOf(group: WardrobeMeshGroup): WardrobeItem[] {
    const iMap = this.itemMap();
    return group.itemIds
      .map((id) => iMap.get(id))
      .filter((item): item is WardrobeItem => Boolean(item));
  }

  isSelected(id: string): boolean {
    return this.selectedSet().has(id);
  }

  isGroupExpanded(groupId: string): boolean {
    return Boolean(this.expandedGroups()[groupId]);
  }

  toggleGroup(e: Event, groupId: string): void {
    e.stopPropagation();
    this.expandedGroups.update((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }

  onSelectClick(e: MouseEvent, id: string): void {
    this.state.store.toggleWardrobeSelectedId(
      id,
      e.shiftKey || e.ctrlKey || e.metaKey || this.state.wardrobeMultiSelect(),
    );
  }

  toggleVisible(e: Event, targetIds: string[], visible: boolean): void {
    e.stopPropagation();
    this.workbench.setWardrobeTargetsVisible(targetIds, visible);
  }

  private async runAsyncAction(kind: BusyAction, fn: () => Promise<void>): Promise<void> {
    this.error.set(null);
    this.busy.set(kind);
    try {
      await fn();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Operation failed.');
    } finally {
      this.busy.set(null);
    }
  }

  onExtractGlb(): void {
    const selected = this.state.wardrobeSelectedIds();
    void this.runAsyncAction('extractGlb', () =>
      this.workbench.extractWardrobeGlb(selected.length > 0 ? selected : undefined),
    );
  }

  onSaveStrippedVrm(): void {
    void this.runAsyncAction('saveVrm', () => this.workbench.saveStrippedVrm());
  }

  onExportStrippedVrm(): void {
    void this.runAsyncAction('exportVrm', () => this.workbench.exportStrippedVrm());
  }
}
