import { ChangeDetectionStrategy, Component, computed, input, model, output, signal, TemplateRef } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { EditFieldComponent, EditFieldOption } from '../../shared/edit-field/edit-field.component';
import { MdHelpComponent } from '../../shared/md-help.component';
import { DrawerComponent } from '../../shared/drawer/drawer.component';
import { GroupMap } from './describe-groups.component';
import { GalleryImage } from '../../core/media/media.types';

/** One authored child-item row (a variant/package OR an add-on). The two are the same
 *  owned child item (`items`, `type='variant'|'addon'`) — this editor is their shared
 *  authoring surface (Liam 2026-11-25: "add-ons are exactly the same as variants, just a
 *  different type"). */
export interface ChildRow {
  id?: string;        // persisted child id (null until first save)
  bpin?: string;      // the child's Ballpark ID
  name: string;
  description: string;
  cost: string;
  qty: string;        // default quantity of this part in a bundle (pV2-ADDONS-02)
  lock: boolean;      // locked = the buyer can't change this part's qty (pV2-ADDONS-02)
  leadTime: string;   // lead time (days) for this part
  groups: GroupMap;   // the 5 describe-groups (measurements/materials/style/features/specifications)
  unit: string;
  serves: string;
  capacity: string;   // max capacity (guests) when unit = capacity
  timeUnit: string;   // the time granularity (hour/day/week) when unit = time
  size: string;       // the size label when unit = size
  images: GalleryImage[];
  color: string;      // chip button colour (--vc); '' = theme accent
  // pV2-ADDONS-BUNDLE-REF-01 — a bundle part curated FROM a catalogue item keeps a back-link
  // to that item (+ the specific variant, if one was picked). Undefined for a hand-typed part.
  sourceItemId?: string;
  variantId?: string;
}

/** pV2-STORE-VARIANT-CHILDREN-01 / pV2-ADDONS-01 — the shared chips + per-row form editor,
 *  mounted for variants (Pricing tab, full) and add-ons (Add Ons tab, simpler subset). Dumb:
 *  rows + selection in, events out; the host owns the state, persistence and image uploads
 *  (the per-row gallery is PROJECTED into the form via `[childImages]`, so upload logic stays
 *  in the host). Chips carry name + price + colour + drag-to-reorder. */
@Component({
  selector: 'app-item-children-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, LucideAngularModule, EditFieldComponent, MdHelpComponent, DrawerComponent, NgTemplateOutlet],
  template: `
    <!-- Two presentations of the SAME rows (Liam 2026-11-28): "buttons" = chips with the form
         stacked below; "picklist" = a scannable GRID with the form as a docked sidebar that
         stays open as you move row to row (the form is mounted once; only selectedIndex
         changes). The layout class flips which one. -->
    <div class="bp-children-layout" [class.bp-children-layout--grid]="isGrid()">
      @if (!drawerOnly()) {
      <div class="bp-children__master">
        @if (isGrid()) {
          <!-- GRID — scannable columns (BPIN · Name · Colour · Cost · Unit · Specify). Click a
               row to edit it in the sidebar; drag to reorder. -->
          <div class="bp-children-grid">
            <div class="bp-children-grid__head" [style.--cols]="gridCols()">
              @if (showColor()) { <span class="bp-children-grid__ctr">Col</span> }
              <span>Name</span>
              <span>Qty</span>
              @if (showCost()) { <span class="bp-children-grid__costhead">Cost{{ currencySuffix() }}@if (estimateEdit()) { <lucide-icon name="layers" [size]="12" /> }</span> }
              @if (showUnit()) {
                <span>Unit</span>
                <span>Specify</span>
              }
              @if (showLock()) { <span class="bp-children-grid__ctr">Lock</span> }
              <span class="bp-children-grid__ctr">Edit</span>
              <span class="bp-children-grid__ctr"><lucide-icon name="trash-2" [size]="12" /></span>
            </div>
            @for (r of rows(); track $index) {
              <div class="bp-children-grid__row" [class.is-on]="selectedIndex() === $index"
                   [style.--cols]="gridCols()"
                   draggable="true"
                   (dragstart)="onDragStart($index, $event)"
                   (dragover)="onDragOver($index, $event)"
                   (dragleave)="onDragLeave($index)"
                   (drop)="onDrop($index, $event)"
                   (dragend)="onDragEnd()"
                   [class.bp-children-grid__row--dragover]="dragOverIndex() === $index && dragIndex() !== $index"
                   (click)="selectRow.emit($index)">
                @if (showColor()) {
                  <span class="bp-children-grid__ctr">
                    <span class="bp-children-grid__swatch" [class.is-empty]="!r.color" [style.--sw]="r.color || 'transparent'">
                      <input type="color" class="bp-children-grid__colorinput" [value]="r.color || '#cccccc'"
                             (click)="$event.stopPropagation()" (input)="emitAt($index, 'color', $any($event.target).value)" aria-label="Colour" />
                    </span>
                  </span>
                }
                <input class="bp-cell bp-cell--text" [value]="r.name" placeholder="Name"
                       (focus)="selectRow.emit($index)" (click)="$event.stopPropagation()"
                       (input)="emitAt($index, 'name', $any($event.target).value)" />
                <input type="number" class="bp-cell bp-cell--num" [value]="r.qty" placeholder="1"
                       (focus)="selectRow.emit($index)" (click)="$event.stopPropagation()"
                       (input)="emitAt($index, 'qty', $any($event.target).value)" />
                @if (showCost()) {
                  <span class="bp-children-grid__cost">
                    <input type="text" inputmode="decimal" class="bp-cell bp-cell--money" [value]="moneyField(r.cost)" placeholder="—"
                           (focus)="selectRow.emit($index)" (click)="$event.stopPropagation()"
                           (input)="emitAt($index, 'cost', stripMoney($any($event.target).value))" />
                    @if (estimateEdit()) {
                      <!-- Build up THIS row's cost from its own estimate (the 3-level nest):
                           opens the child item's cost build-up for the correct child. -->
                      <button type="button" class="bp-children-grid__estbtn" title="Build up this cost from an estimate"
                              aria-label="Open estimate build-up"
                              (click)="$event.stopPropagation(); openEstimate.emit($index)">
                        <lucide-icon name="layers" [size]="14" />
                      </button>
                    }
                  </span>
                }
                @if (showUnit()) {
                <select class="bp-cell bp-cell--select" [ngModel]="r.unit"
                        (focus)="selectRow.emit($index)" (click)="$event.stopPropagation()"
                        (ngModelChange)="emitAt($index, 'unit', $event)">
                  @for (o of unitOptions(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
                </select>
                <!-- Specify — the unit-driven qualifier, editable inline (number for serves/capacity,
                     a picklist for time unit / size). -->
                @switch (r.unit) {
                  @case ('time') {
                    <select class="bp-cell bp-cell--select" [ngModel]="r.timeUnit"
                            (focus)="selectRow.emit($index)" (click)="$event.stopPropagation()"
                            (ngModelChange)="emitAt($index, 'timeUnit', $event)">
                      @for (o of timeUnitOptions(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
                    </select>
                  }
                  @case ('platter') {
                    <input type="number" class="bp-cell bp-cell--num" [value]="r.serves" placeholder="Serves"
                           (focus)="selectRow.emit($index)" (click)="$event.stopPropagation()"
                           (input)="emitAt($index, 'serves', $any($event.target).value)" />
                  }
                  @case ('size') {
                    <select class="bp-cell bp-cell--select" [ngModel]="r.size"
                            (focus)="selectRow.emit($index)" (click)="$event.stopPropagation()"
                            (ngModelChange)="emitAt($index, 'size', $event)">
                      @for (o of sizeOptions(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
                    </select>
                  }
                  @case ('capacity') {
                    <input type="number" class="bp-cell bp-cell--num" [value]="r.capacity" placeholder="Max"
                           (focus)="selectRow.emit($index)" (click)="$event.stopPropagation()"
                           (input)="emitAt($index, 'capacity', $any($event.target).value)" />
                  }
                  @default { <span class="bp-children-grid__muted">—</span> }
                }
                }
                <!-- Lock — a locked part's qty is fixed for the buyer (pV2-ADDONS-02). Hidden for
                     bundles, where the bundle's cost field is the lock (Liam 2026-12-10). -->
                @if (showLock()) {
                <button type="button" class="bp-children-grid__lock" [class.is-on]="r.lock"
                        [attr.aria-pressed]="r.lock" [attr.aria-label]="r.lock ? 'Locked' : 'Unlocked'"
                        (click)="$event.stopPropagation(); selectRow.emit($index); emitAt($index, 'lock', (!r.lock).toString())">
                  <lucide-icon [name]="r.lock ? 'lock' : 'lock-open'" [size]="14" />
                </button>
                }
                <!-- Edit — opens the drawer (images + description) for this row. -->
                <button type="button" class="bp-children-grid__editbtn" aria-label="Edit details"
                        (click)="$event.stopPropagation(); edit($index)">
                  <lucide-icon name="square-pen" [size]="15" />
                </button>
                <!-- Trash — remove this row inline, no need to open the drawer (Liam 2026-12-08). -->
                <button type="button" class="bp-children-grid__delbtn" [attr.aria-label]="'Remove this ' + label()"
                        (click)="$event.stopPropagation(); remove.emit($index)">
                  <lucide-icon name="trash-2" [size]="15" />
                </button>
              </div>
            }
            <button type="button" class="bp-children-grid__add" (click)="add.emit()">
              <lucide-icon name="plus" [size]="15" /> Add {{ label() }}
            </button>
          </div>
        } @else {
          <!-- CHIPS — the SAME chip the buyer sees. Click to edit below; drag to reorder. -->
          <div class="mt-3 flex flex-wrap items-stretch gap-2">
            @for (r of rows(); track $index) {
              <button type="button" class="bp-variant-chip bp-variant-chip--draggable"
                      [class.bp-variant-chip--on]="selectedIndex() === $index"
                      [class.bp-variant-chip--dragging]="dragIndex() === $index"
                      [class.bp-variant-chip--dragover]="dragOverIndex() === $index && dragIndex() !== $index"
                      [style.--vc]="r.color || 'var(--theme-accent)'"
                      draggable="true"
                      (dragstart)="onDragStart($index, $event)"
                      (dragover)="onDragOver($index, $event)"
                      (dragleave)="onDragLeave($index)"
                      (drop)="onDrop($index, $event)"
                      (dragend)="onDragEnd()"
                      (click)="selectRow.emit($index)">
                @if (selectedIndex() === $index) { <lucide-icon class="bp-variant-chip__tick" name="check" [size]="15" /> }
                <span class="bp-variant-chip__name">{{ r.name.trim() || 'Untitled' }}</span>
                @if (chipPrice(r.cost); as cp) { <span class="bp-variant-chip__price">{{ cp }}</span> }
              </button>
            }
            <button type="button" class="bp-variant-chip bp-variant-chip--add" (click)="add.emit()" [attr.aria-label]="'Add ' + label()">
              <lucide-icon name="plus" [size]="18" />
            </button>
          </div>
        }
      </div>
      }

    <!-- Picklist: the per-row edit opens in the standard right-side drawer (app-drawer → p-drawer,
         appendTo body — positions correctly over any transformed ancestor). Buttons: the form sits
         below the chips as before. The images ride in via a TemplateRef, so the ONE form template
         can be rendered in either place (Liam 2026-11-28). In drawerOnly mode there's no inline grid,
         so the drawer is the only thing rendered (Liam 2026-12-10). -->
    @if (isGrid() || drawerOnly()) {
      <app-drawer [(open)]="drawerOpen" [title]="selectedRow()?.name?.trim() || 'Details'" width="440px">
        <ng-container [ngTemplateOutlet]="childForm" />
      </app-drawer>
    } @else {
      <div class="mt-4"><ng-container [ngTemplateOutlet]="childForm" /></div>
    }
    </div>

    <ng-template #childForm>
    @if (selectedRow(); as r) {
      <div class="flex flex-col gap-4">
        <!-- Name, cost, unit + specify show in the drawer in BOTH presentations now (Liam 2026-12-10
             — the picklist Edit drawer should edit them too, not only the inline grid). Colour stays
             grid-only in picklist (the swatch column already edits it); buttons mode has no grid so it
             shows the colour here. -->
        <div class="flex items-end gap-3">
          <app-edit-field class="flex-1" label="Product name" density="page" [editing]="true" [value]="r.name" (valueChange)="patch('name', $event)" />
          @if (!isGrid() && showColor()) {
            <div class="shrink-0">
              <label class="bp-field-label block">Colour</label>
              <span class="relative mt-2 inline-block">
                <span class="bp-swatch" [class.bp-swatch--empty]="!r.color" [style.--sw]="r.color || 'transparent'">
                  <input type="color" class="bp-swatch__input" [value]="r.color || '#cccccc'" (input)="patch('color', $any($event.target).value)" aria-label="Button colour" />
                </span>
                @if (r.color) {
                  <button type="button" class="bp-swatch__clear" (click)="patch('color', '')" aria-label="Clear colour"><lucide-icon name="x" [size]="10" /></button>
                }
              </span>
            </div>
          }
        </div>

        <!-- The row's own gallery — the host passes it as a template (upload logic stays there). -->
        @if (imagesTpl()) {
          <div>
            <label class="bp-field-label">Images</label>
            <div class="mt-2 max-w-md">
              <ng-container [ngTemplateOutlet]="imagesTpl()" />
            </div>
          </div>
        }

        <div>
          <label class="bp-field-label">Description <app-md-help class="ml-1.5 align-middle" /></label>
          <textarea class="bp-store-textarea mt-1" rows="4" [ngModel]="r.description" (ngModelChange)="patch('description', $event)" placeholder="What's included…"></textarea>
        </div>

        <!-- Per-part Details (BPIN + Lead Time + the 5 describe-groups) are HIDDEN for children
             (Liam 2026-12-02): a child is a full item in its own right, so its attributes are
             edited by opening its card in the shop — not re-authored inline here. The grid keeps
             name/cost/unit/specify; the drawer keeps images + description. -->

        <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
          @if (showCost()) {
            <app-edit-field [label]="'Cost' + currencySuffix()" type="number" density="page" [editing]="true" [value]="r.cost" (valueChange)="patch('cost', $event)" />
          }
          @if (showUnit()) {
            <app-edit-field label="Unit" type="select" density="page" [options]="unitOptions()" [editing]="true" [value]="r.unit" (valueChange)="patch('unit', $event)" />
            <!-- The unit-driven "specify" field — same as the item itself (Liam 2026-11-25):
                 time → granularity (week), platter → serves, size → size, capacity → guests. -->
            @switch (r.unit) {
              @case ('time') {
                <app-edit-field label="Time unit" type="select" density="page" [options]="timeUnitOptions()" [editing]="true" [value]="r.timeUnit" (valueChange)="patch('timeUnit', $event)" />
              }
              @case ('platter') {
                <app-edit-field label="Serves" type="number" density="page" [editing]="true" [value]="r.serves" (valueChange)="patch('serves', $event)" />
              }
              @case ('size') {
                <app-edit-field label="Size" type="select" density="page" [options]="sizeOptions()" [editing]="true" [value]="r.size" (valueChange)="patch('size', $event)" />
              }
              @case ('capacity') {
                <app-edit-field label="Max capacity (guests)" type="number" density="page" [editing]="true" [value]="r.capacity" (valueChange)="patch('capacity', $event)" />
              }
            }
          }
        </div>

        <button type="button" class="bp-btn-outline bp-body-small self-start" (click)="remove.emit(selectedIndex())">
          <lucide-icon name="trash-2" [size]="14" /> Remove this {{ label() }}
        </button>
      </div>
    }
    </ng-template>
  `,
  styles: [
    `
      /* Grid presentation (Liam 2026-11-28) — scannable rows; the per-row edit opens in the
         shared right-side app-drawer (so its own fixed/overlay styles live there). */
      /* Breathing room below the group controls (Show as / Selection) and below the table (Liam 2026-11-28). */
      .bp-children-grid { border: 1px solid var(--color-border-hairline); border-radius: var(--radius-card); overflow: hidden auto; margin: 0.85rem 0 1.5rem; }
      .bp-children-grid__head, .bp-children-grid__row {
        display: grid; grid-template-columns: var(--cols); align-items: center; gap: 0.6rem;
        padding: 0.55rem 0.85rem; min-width: 0;
      }
      .bp-children-grid__head {
        font-size: var(--text-xs); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase;
        color: var(--color-text-secondary); background: var(--color-fill); border-bottom: 1px solid var(--color-border-hairline);
      }
      .bp-children-grid__row {
        border-bottom: 1px solid var(--color-border-hairline); cursor: pointer; font-size: var(--text-sm);
        border-left: 2px solid transparent; transition: background 0.12s ease;
      }
      .bp-children-grid__row:hover { background: var(--color-fill); }
      .bp-children-grid__row.is-on { background: var(--color-accent-soft, color-mix(in srgb, var(--theme-accent) 10%, transparent)); border-left-color: var(--theme-accent); }
      .bp-children-grid__row--dragover { box-shadow: inset 0 2px 0 var(--theme-accent); }
      .bp-children-grid__ref { font-size: var(--text-xs); color: var(--color-text-muted); font-family: var(--font-mono, monospace); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .bp-children-grid__num { text-align: right; font-variant-numeric: tabular-nums; }
      .bp-children-grid__ctr { text-align: center; justify-self: center; }
      .bp-children-grid__incl { color: var(--color-text-muted); font-style: italic; }
      .bp-children-grid__muted { color: var(--color-text-secondary); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      /* Editable cells — borderless until hover/focus so the grid reads clean but edits in place. */
      .bp-cell {
        width: 100%; min-width: 0; font: inherit; color: var(--color-text); background: transparent;
        border: 1px solid transparent; border-radius: var(--radius-field, 0.4rem); padding: 0.2rem 0.4rem;
      }
      .bp-cell:hover { border-color: var(--color-border-hairline); }
      .bp-cell:focus { outline: none; border-color: var(--theme-accent); background: var(--color-surface, var(--color-bg)); }
      .bp-cell--text { font-weight: 600; }
      /* All data fields left-justified (Liam 2026-11-28); digits stay tabular for alignment. */
      .bp-cell--num { text-align: left; font-variant-numeric: tabular-nums; }
      .bp-cell--money { text-align: left; font-variant-numeric: tabular-nums; }
      /* Set Build scope — cost cell pairs the money input with a "build up" layers button;
         the header gets a small layers glyph so the column reads as estimate-driven. */
      .bp-children-grid__costhead { display: inline-flex; align-items: center; gap: 0.3rem; }
      .bp-children-grid__cost { display: inline-flex; align-items: center; gap: 0.2rem; min-width: 0; }
      .bp-children-grid__estbtn {
        display: inline-flex; align-items: center; justify-content: center; flex: none;
        width: 1.6rem; height: 1.6rem; border-radius: 0.4rem; border: 1px solid transparent;
        color: var(--color-text-muted); background: transparent; cursor: pointer;
      }
      .bp-children-grid__estbtn:hover { border-color: var(--color-border-hairline); color: var(--theme-accent); background: var(--color-accent-soft, color-mix(in srgb, var(--theme-accent) 12%, transparent)); }
      .bp-cell--select { appearance: none; -webkit-appearance: none; cursor: pointer; color: var(--color-text-secondary); }
      .bp-children-grid__swatch {
        display: inline-flex; align-items: center; justify-content: center; position: relative;
        width: 1.1rem; height: 1.1rem; border-radius: 0.3rem; background: var(--sw); border: 1px solid var(--color-border-hairline); cursor: pointer;
      }
      .bp-children-grid__swatch.is-empty { background: repeating-conic-gradient(var(--color-fill) 0 25%, transparent 0 50%) 0 / 0.5rem 0.5rem; }
      .bp-children-grid__colorinput { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; border: none; padding: 0; }
      .bp-children-grid__lock {
        display: inline-flex; align-items: center; justify-content: center; justify-self: center;
        width: 1.75rem; height: 1.75rem; border-radius: 0.4rem; border: 1px solid transparent;
        color: var(--color-text-muted); background: transparent; cursor: pointer;
      }
      .bp-children-grid__lock:hover { border-color: var(--color-border-hairline); color: var(--color-text-secondary); }
      .bp-children-grid__lock.is-on { color: var(--theme-accent); background: var(--color-accent-soft, color-mix(in srgb, var(--theme-accent) 12%, transparent)); }
      .bp-children-grid__editbtn {
        display: inline-flex; align-items: center; justify-content: center; justify-self: center;
        width: 1.9rem; height: 1.9rem; border-radius: 0.4rem; border: none;
        color: var(--color-text-secondary); background: transparent; cursor: pointer;
      }
      .bp-children-grid__editbtn:hover { color: var(--theme-accent); }
      .bp-children-grid__delbtn {
        display: inline-flex; align-items: center; justify-content: center; justify-self: center;
        width: 1.9rem; height: 1.9rem; border-radius: 0.4rem; border: none;
        color: var(--color-text-muted); background: transparent; cursor: pointer;
      }
      .bp-children-grid__delbtn:hover { color: var(--color-danger, #dc2626); background: color-mix(in srgb, var(--color-danger, #dc2626) 10%, transparent); }
      .bp-children-grid__add {
        display: flex; align-items: center; gap: 0.4rem; width: 100%; padding: 0.55rem 0.85rem;
        font-size: var(--text-sm); font-weight: 500; color: var(--theme-accent); background: none; cursor: pointer;
      }
      .bp-children-grid__add:hover { background: var(--color-fill); }
    `,
  ],
})
export class ItemChildrenEditorComponent {
  /** The authored rows + the selected index (host-owned state). */
  readonly rows = input<ChildRow[]>([]);
  readonly selectedIndex = input<number>(0);
  /** Noun for the Add / Remove affordances ("package" / "add-on"). */
  readonly label = input<string>('package');
  /** Per-surface field toggles — variants show the colour swatch; cost hides in Volume
   *  mode. The unit-driven "specify" field shows for ALL children (Liam 2026-11-25). */
  readonly showColor = input<boolean>(true);
  readonly showCost = input<boolean>(true);
  /** Show the Unit + Specify columns/fields. A fixed-price bundle has ONE unit (set on the bundle),
   *  so its parts are just quantities — the per-part unit is dropped there (Liam 2026-12-10). */
  readonly showUnit = input<boolean>(true);
  /** Show the per-row Lock column. Bundles no longer lock individual parts — the bundle's cost field
   *  IS the lock (enter a cost → fixed set; leave empty → priced from parts) — so it's hidden there
   *  (Liam 2026-12-10). */
  readonly showLock = input<boolean>(true);
  /** Set Build scope only — the cost is built up from the child's OWN estimate, so each
   *  row shows a layers button that opens that child's cost build-up (Liam 2026-12-04). */
  readonly estimateEdit = input<boolean>(false);
  readonly currencySuffix = input<string>('');
  readonly unitOptions = input<EditFieldOption[]>([]);
  readonly timeUnitOptions = input<EditFieldOption[]>([]);
  readonly sizeOptions = input<EditFieldOption[]>([]);
  /** How the rows are shown (the "Show as" control): 'buttons' = chips + form below;
   *  'picklist' = a grid with the form in a right-side drawer (Liam 2026-11-28). */
  readonly presentation = input<'buttons' | 'picklist'>('buttons');
  /** The host's per-row image gallery, passed as a template (not projected) so the form can be
   *  rendered either below the chips or inside the drawer. The host owns the upload handlers. */
  readonly imagesTpl = input<TemplateRef<unknown> | null>(null);
  /** Drawer-only mount (Liam 2026-12-10): render JUST the overlay edit drawer, no inline grid/chips.
   *  Lets a host (the Listing) open the SAME row editor in place by binding `drawerOpen`, without a
   *  second copy of the grid. The drawer is body-appended, so it floats over whatever tab is shown. */
  readonly drawerOnly = input<boolean>(false);

  readonly selectRow = output<number>();
  readonly add = output<void>();
  /** Open the estimate build-up for the row at this index (Set Build scope). */
  readonly openEstimate = output<number>();
  readonly remove = output<number>();
  /** Edit a field of the SELECTED row — the host applies it at `selectedIndex`. */
  readonly patchRow = output<{ key: keyof ChildRow; value: string }>();
  /** Edit a field of a SPECIFIC row (inline grid editing) — the host applies it at `index`. */
  readonly patchAt = output<{ index: number; key: keyof ChildRow; value: string }>();
  /** The selected row's describe-groups changed — the host stores the map at `selectedIndex`. */
  readonly patchGroups = output<GroupMap>();
  /** Drag-to-reorder: move row `from` to index `to` (host does the array move + save). */
  readonly reorder = output<{ from: number; to: number }>();

  protected readonly selectedRow = computed<ChildRow | null>(() => this.rows()[this.selectedIndex()] ?? null);

  protected patch(key: keyof ChildRow, value: string): void {
    this.patchRow.emit({ key, value });
  }
  /** Inline grid edit — patch a specific row (not just the selected one). */
  protected emitAt(index: number, key: keyof ChildRow, value: string): void {
    this.patchAt.emit({ index, key, value });
  }
  /** The cost cell's displayed value — thousands-separated ("1,800"), whole £ when round. */
  protected moneyField(cost: string): string {
    if (cost === '' || cost == null) return '';
    const n = Number(String(cost).replace(/,/g, ''));
    if (!Number.isFinite(n)) return cost;
    const digits = Number.isInteger(n) ? 0 : 2;
    return n.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: 2 });
  }
  /** Strip the commas back out before emitting, so the model keeps a plain number string. */
  protected stripMoney(val: string): string { return (val || '').replace(/[^0-9.]/g, ''); }

  // ── Grid presentation (Liam 2026-11-28) ──────────────────────────────────────
  protected readonly isGrid = computed(() => this.presentation() === 'picklist');
  /** The edit drawer's open state (grid mode) — opens when you work on a row, closes via its X.
   *  It stays open and just re-binds as you move row to row. A two-way model so a host can open it
   *  from elsewhere (e.g. clicking an option pill on the Listing — Liam 2026-12-10). */
  readonly drawerOpen = model<boolean>(false);
  /** Select a row AND open the drawer on it (row click / cell focus). */
  protected edit(index: number): void {
    this.selectRow.emit(index);
    this.drawerOpen.set(true);
  }
  /** The grid column template — adapts to which columns are shown (colour, cost). */
  protected readonly gridCols = computed(() => {
    const cols: string[] = [];
    if (this.showColor()) cols.push('2.6rem');       // Colour (first)
    cols.push('minmax(0, 1.6fr)');                   // Name
    cols.push('4rem');                               // Qty
    if (this.showCost()) cols.push(this.estimateEdit() ? '7.75rem' : '5.5rem');  // Cost (+layers btn in scope)
    if (this.showUnit()) cols.push('minmax(0, 1fr)', 'minmax(0, 1fr)');   // Unit · Specify
    if (this.showLock()) cols.push('2.75rem');       // Lock
    cols.push('2.5rem');                             // Edit (opens the drawer)
    cols.push('2.5rem');                             // Trash (remove inline)
    return cols.join(' ');
  });
  /** A short reference for the row (its id tail, or "New" until saved) — stands in for the
   *  BPIN column until that's wired through. */
  protected refText(r: ChildRow): string { return r.id ? '#' + r.id.slice(-4) : 'New'; }
  /** The cost cell — "Included" for a £0 part (structural, not a cost), else the money. */
  protected isIncluded(cost: string): boolean { return cost !== '' && cost != null && Number(cost) === 0; }
  protected costText(cost: string): string {
    if (cost === '' || cost == null) return '—';
    if (Number(cost) === 0) return 'Included';
    return this.chipPrice(cost) || '—';
  }
  /** The unit as a readable label (via the passed unit options). */
  protected unitText(r: ChildRow): string {
    return this.unitOptions().find((o) => o.value === r.unit)?.label ?? (r.unit || '—');
  }
  /** The unit-driven "specify" value as text — time unit, serves, or size (matches the form). */
  protected specifyText(r: ChildRow): string {
    switch (r.unit) {
      case 'time': return this.timeUnitOptions().find((o) => o.value === r.timeUnit)?.label ?? (r.timeUnit || '');
      case 'platter': return r.serves ? r.serves + ' guests' : '';
      case 'size': return this.sizeOptions().find((o) => o.value === r.size)?.label ?? (r.size || '');
      case 'capacity': return r.capacity ? 'Max ' + r.capacity : '';
      default: return '';
    }
  }

  /** The chip's price label — house money format (thousands commas; whole £ when round,
   *  2 dp with pence). '' when the row has no cost. */
  protected chipPrice(cost: string): string {
    if (cost === '' || cost == null) return '';
    const n = Number(cost);
    if (!Number.isFinite(n)) return '';
    const digits = Number.isInteger(n) ? 0 : 2;
    return '£' + n.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: 2 });
  }

  // Drag-to-reorder (presentational; emits reorder on drop) ───────────────────────────
  protected readonly dragIndex = signal<number | null>(null);
  protected readonly dragOverIndex = signal<number | null>(null);
  protected onDragStart(i: number, e: DragEvent): void {
    this.dragIndex.set(i);
    if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); }
  }
  protected onDragOver(i: number, e: DragEvent): void {
    if (this.dragIndex() === null) return; // only react to a chip drag (not a file drag)
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    this.dragOverIndex.set(i);
  }
  protected onDragLeave(i: number): void {
    if (this.dragOverIndex() === i) this.dragOverIndex.set(null);
  }
  protected onDrop(i: number, e: DragEvent): void {
    const from = this.dragIndex();
    this.dragIndex.set(null);
    this.dragOverIndex.set(null);
    if (from === null) return;
    e.preventDefault();
    if (from === i) return;
    this.reorder.emit({ from, to: i });
  }
  protected onDragEnd(): void { this.dragIndex.set(null); this.dragOverIndex.set(null); }
}
