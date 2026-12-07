import { ChangeDetectionStrategy, Component, OnInit, OnDestroy, computed, effect, inject, input, linkedSignal, output, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { CatalogueService } from '../../core/marketplace/catalogue.service';
import { CategoryInfo, CatalogueItem } from '../../shared/catalogue/catalogue.types';
import { ProjectService, MyComponent, ComponentInput } from '../../core/projects/project.service';
import { StoreItemService } from '../../core/store/store-item.service';
import { ApiService } from '../../core/api.service';
import { QuoteLine } from '../../core/projects/project.types';
import { ItemizedRow, quoteLineToCatalogueItem, revisedFromParts } from './quote-line.util';
import { ItemPreviewComponent } from '../marketplace/rail/item-preview.component';
import { ShuttleComponent, ShuttleItem, ShuttlePick } from '../../shared/shuttle/shuttle.component';
import { RateInputComponent } from './rate-input.component';
import { estimateSubtotal, estimateLineTotal } from './estimate-total.util';

interface Row {
  id: string | null;
  name: string;
  cost: number | null;
  qty: number;
  unit: string | null;
  categoryId: string | null;
  included: boolean;
  /** Draft enrichment shown in the right rail (client-only for now — not yet
   *  persisted): a free-text description and an image (data URL). */
  description: string | null;
  image: string | null;
  _k: number;
}
let RUID = 0;


/** pV2-BUILDUP-02 — the supplier "Customize" dialog. Builds a line up from child
 *  components, grouped by category. LEFT = the supplier's reusable components.
 *  RIGHT = the editable table (category · name · cost · qty · unit-picklist ·
 *  include), grouped into category bands. Re-openable (pre-loads + reconciles);
 *  a pricing footer rolls the cost up and sets the revised item price. */
@Component({
  selector: 'app-customize-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, FormsModule, LucideAngularModule, ItemPreviewComponent, ShuttleComponent, RateInputComponent],
  host: { class: 'contents' },
  styles: [`
    /* Native <select> chevrons crowd the value in narrow cells — replace the
       browser arrow with a padded custom chevron so it clears the text. */
    select.bp-select {
      appearance: none;
      -webkit-appearance: none;
      padding-right: 1.4rem;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none' stroke='%2394a3b8' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3 4.5 6 7.5 9 4.5'/%3E%3C/svg%3E");
      background-repeat: no-repeat;
      background-position: right 0.45rem center;
      background-size: 0.7rem;
    }
  `],
  template: `
    <div [class.p-4]="!chromeless()">
      <!-- Back out of the builder without saving (returns to the thread) +
           the running totals (Customizations / Revised) in the header.
           Hidden wholesale when the host provides its own hero (chromeless). -->
      @if (!chromeless()) {
      <div class="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <div class="flex items-center gap-5">
          @if (!embedded()) {
            <button type="button" class="flex items-center gap-2 bp-body-small text-secondary transition-colors hover:text-text" (click)="cancel.emit()">
              <lucide-icon name="arrow-left" [size]="16" /> Back to conversation
            </button>
          }
          <button type="button" class="inline-flex items-center gap-1.5 bp-body-small text-secondary transition-colors hover:text-[var(--theme-accent)]" (click)="replayDemo()">
            <lucide-icon name="circle-help" [size]="15" /> Show me around
          </button>
        </div>
        <div class="flex flex-wrap items-baseline gap-x-6 gap-y-1">
          @if (itemMode()) {
            <!-- Margin ignored for now (assumed built into the component costs):
                 one total, no margin control. -->
            <span><span class="bp-caption">Total</span> <span class="bp-price-large ml-1 tabular-nums">£{{ withMargin() | number: '1.0-0' }}</span></span>
          } @else {
            <span><span class="bp-caption">Upgrades</span> <span class="bp-body-small ml-1 text-secondary tabular-nums">£{{ costTotal() | number: '1.0-0' }}</span></span>
            <span><span class="bp-caption">Revised</span> <span class="bp-price-large ml-1 tabular-nums">£{{ withMargin() | number: '1.0-0' }}</span></span>
          }
        </div>
      </div>
      }
      <div class="grid grid-cols-1 gap-5">
          <!-- The editable estimate, grouped by category — full width. The
               selected-component editor pops as a dialog (below), not a right rail. -->
          <div class="relative min-w-0">

            <!-- Customize demo — the RUNNING steps show one bubble at the top of
                 the builder (own layer → no layout shift); the active field
                 GLOWS (.bp-demo-hl). The opt-in ("ask") is anchored to the Base
                 row itself (below). -->
            @if (coachPhase() === 'run') {
              <div class="pointer-events-none absolute inset-x-0 top-0 z-40 flex justify-center">
                <div class="bp-coachmark bp-coachmark--down pointer-events-auto">
                  <p class="bp-coachmark__text">{{ demoText() }}</p>
                  <div class="bp-coachmark__foot">
                    <span class="bp-caption">{{ demoStep() + 1 }} / {{ demoCount }}</span>
                    <button type="button" class="bp-coachmark__ok" (click)="demoNext()">{{ isLastStep() ? 'Done' : 'Next' }}</button>
                  </div>
                </div>
              </div>
            }

            <!-- One card per category (Final-Quote card). The Extras/margin card
                 is hidden for now (cardGroups filters it). -->
            @for (grp of cardGroups(); track grp.categoryId ?? '__extras') {
              @if (grp.categoryId === feesCategoryId() && subtotalBeforeFees() > 0) {
                <!-- Subtotal above Fees — project-quote styling (bp-list-title + bp-amount). -->
                <div class="mb-3 flex items-center justify-between px-3 py-2.5">
                  <span class="bp-list-title">Subtotal</span>
                  <span class="bp-amount text-text tabular-nums">£{{ subtotalBeforeFees() | number: '1.0-0' }}</span>
                </div>
              }
              <!-- overflow:visible (inline — beats .bp-card's overflow:hidden) so
                   the coachmark anchored to a row isn't clipped by the card. -->
              <div class="mb-3 bp-card" style="overflow: visible">
                <button type="button" class="flex w-full items-center gap-3.5 p-3 text-left" (click)="toggleCat(grp.isExtras ? '__extras' : grp.categoryId)">
                  <lucide-icon [name]="grp.isExtras ? 'sparkles' : catIcon(grp.categoryId)" [size]="30" [strokeWidth]="1.5" class="shrink-0 text-[var(--theme-accent)]" />
                  <span class="min-w-0 flex-1">
                    <span class="bp-list-title block truncate text-[length:var(--text-2xl)]">{{ grp.isExtras ? 'Extras' : catName(grp.categoryId) }}</span>
                  </span>
                  <span class="bp-amount shrink-0 text-text tabular-nums">£{{ catCardTotal(grp) | number: '1.0-0' }}</span>
                  <lucide-icon [name]="isCatOpen(grp.isExtras ? '__extras' : grp.categoryId) ? 'chevron-down' : 'chevron-right'" [size]="18" class="shrink-0 text-muted" />
                </button>
                @if (isCatOpen(grp.isExtras ? '__extras' : grp.categoryId)) {
                <div class="border-t border-hairline">
                  @if (grp.isExtras || grp.rows.length || isBaseCat(grp.categoryId)) {
                    <div class="grid grid-cols-[108px_1fr_78px_104px_104px_84px_52px] items-center gap-1.5 border-b border-hairline bg-fill px-2.5 py-2 bp-field-label">
                      <span>Category</span><span>Item</span><span class="text-center">Cost £</span><span class="text-center">Qty</span><span>Unit</span><span class="text-center">Total</span><span></span>
                    </div>
                  }
                  @if (isBaseCat(grp.categoryId)) {
                    <!-- The item itself — row-0, a "project component": editable
                         cost/qty/unit + Inc; can't be removed or re-categorised. -->
                    <div class="relative grid cursor-pointer grid-cols-[108px_1fr_78px_104px_104px_84px_52px] items-center gap-1.5 border-b border-hairline px-2.5 py-1" [class.bg-fill]="parentSelected()" (click)="selectParent()">
                      <!-- Opt-in coachmark, anchored to (and pointing at) the Base row. -->
                      @if (coachPhase() === 'ask') {
                        <div class="pointer-events-none absolute bottom-full left-1/2 z-40 -translate-x-1/2 pb-1.5" (click)="$event.stopPropagation()">
                          <div class="bp-coachmark bp-coachmark--down pointer-events-auto">
                            <p class="bp-coachmark__text">This is your {{ parentName() || 'item' }} base cost. Adding extras is easy — want me to show you?</p>
                            <div class="bp-coachmark__foot">
                              <button type="button" class="bp-coachmark__skip" (click)="dismissDemo()">No thanks</button>
                              <button type="button" class="bp-coachmark__ok" (click)="startDemo()">Show me</button>
                            </div>
                          </div>
                        </div>
                      }
                      <span class="px-2 bp-body-small text-secondary">Base</span>
                      <span class="px-2 bp-body-small font-medium text-text truncate">{{ parentName() || 'Original item' }}</span>
                      <input type="number" class="bp-input-field text-center tabular-nums" [ngModel]="baseRate()" (ngModelChange)="baseRate.set($event)" (click)="$event.stopPropagation()" />
                      <span class="justify-self-center" (click)="$event.stopPropagation()">
                        <app-rate-input [value]="baseQty() || 1" [min]="0" [stepBy]="0.5" label="base quantity" (rateCommit)="baseQty.set($event)" />
                      </span>
                      <select class="bp-input-field bp-select" [ngModel]="baseUnitDraft()" (ngModelChange)="baseUnitDraft.set($event || null)" (click)="$event.stopPropagation()">
                        <option [ngValue]="null">—</option>
                        @for (g of unitGroups(); track g.label) {
                          <optgroup [label]="g.label">
                            @for (u of g.items; track u.code) { <option [ngValue]="u.code">{{ u.label }}</option> }
                          </optgroup>
                        }
                      </select>
                      <span class="text-center tabular-nums bp-body-small text-text">£{{ baseCost() | number: '1.0-0' }}</span>
                      <span></span>
                    </div>
                  }
                  @if (grp.isExtras) {
                    <!-- Margin as a grid row (same format as a component row):
                         Extra · Margin · % (in the Cost column) · Total. -->
                    <div class="grid grid-cols-[108px_1fr_78px_104px_104px_84px_52px] items-center gap-1.5 border-b border-hairline px-2.5 py-1">
                      <span class="px-2 bp-body-small text-secondary">Extra</span>
                      <span class="px-2 bp-body-small font-medium text-text">Margin</span>
                      <input type="number" min="0" max="100" step="1" class="bp-input-field text-center tabular-nums" [ngModel]="margin()" (ngModelChange)="margin.set($event)" />
                      <span></span>
                      <span class="text-center bp-body-small text-muted">%</span>
                      <span class="text-center tabular-nums bp-body-small text-text">£{{ marginAmount() | number: '1.0-0' }}</span>
                      <span></span>
                    </div>
                  }
                  @for (r of grp.rows; track r._k) {
                    <div class="grid grid-cols-[108px_1fr_78px_104px_104px_84px_52px] items-center gap-1.5 border-b border-hairline px-2.5 py-1" [class.bg-fill]="r._k === selectedRowK()">
                      <select class="bp-input-field bp-select" [ngModel]="r.categoryId" (ngModelChange)="setCategory(r, $event)">
                        <option [ngValue]="null">—</option>
                        @for (c of categories(); track c.id) { <option [ngValue]="c.id">{{ c.name }}</option> }
                      </select>
                      <input class="bp-input-field" [class.bp-demo-hl]="demoHl(r, 'name')" placeholder="Component" [ngModel]="r.name" (ngModelChange)="r.name = $event; rows.set([...rows()])" autocomplete="off" />
                      <input type="number" class="bp-input-field text-center tabular-nums" [class.bp-demo-hl]="demoHl(r, 'cost')" [placeholder]="r.unit === '%' ? '%' : '—'" [ngModel]="r.cost" (ngModelChange)="r.cost = $event; rows.set([...rows()])" />
                      <span class="justify-self-center" [class.bp-demo-hl]="demoHl(r, 'qty')" (click)="$event.stopPropagation()">
                        @if (r.unit === '%') { <span class="bp-body-small text-muted">—</span> }
                        @else { <app-rate-input [value]="r.qty || 1" [min]="0" [stepBy]="0.5" label="quantity" (rateCommit)="r.qty = $event; rows.set([...rows()])" /> }
                      </span>
                      <select class="bp-input-field bp-select" [class.bp-demo-hl]="demoHl(r, 'unit')" [ngModel]="r.unit" (ngModelChange)="r.unit = ($event || null); rows.set([...rows()])">
                        <option [ngValue]="null">—</option>
                        <option [ngValue]="'%'">% of subtotal</option>
                        @for (g of unitGroups(); track g.label) {
                          <optgroup [label]="g.label">
                            @for (u of g.items; track u.code) { <option [ngValue]="u.code">{{ u.label }}</option> }
                          </optgroup>
                        }
                      </select>
                      <span class="text-center tabular-nums bp-body-small" [class.text-muted]="!r.included || !r.name.trim()" [class.text-text]="r.included && r.name.trim()">{{ r.name.trim() && r.cost != null ? ('£' + (lineTotal(r) | number: '1.0-0')) : '—' }}</span>
                      <span class="flex items-center justify-end gap-0.5">
                        <button type="button" class="rounded-md p-1 text-muted hover:text-text" aria-label="Edit details" title="Edit details" (click)="selectRow(r)"><lucide-icon name="pencil" [size]="14" /></button>
                        <button type="button" class="rounded-md p-1 text-muted hover:text-danger" [class.bp-demo-hl]="demoHl(r, 'remove')" aria-label="Remove" (click)="removeRow(r)"><lucide-icon name="trash-2" [size]="14" /></button>
                      </span>
                    </div>
                  }
                  <!-- Per-card footer: Explore (category-scoped) + Add. Hidden in
                       the agency's read-only client-facing view. -->
                  @if (!readOnly()) {
                    <div class="flex items-center gap-4 p-3">
                      <button type="button" class="bp-body-small inline-flex items-center gap-1 text-secondary hover:text-text" (click)="openExplore(grp.isExtras ? null : grp.categoryId)">
                        <lucide-icon name="layout-grid" [size]="14" /> Explore components
                      </button>
                      <button type="button" class="bp-body-small inline-flex items-center gap-1 text-secondary hover:text-text" (click)="addRowIn(grp.isExtras ? null : grp.categoryId)">
                        <lucide-icon name="plus" [size]="14" /> Add component
                      </button>
                    </div>
                  }
                </div>
                }
              </div>
            }

            <div class="mt-3 flex items-center gap-2">
              @if (readOnly()) {
                <!-- pV2-INTENT-02 #4 — the agency's client-facing view: read-only,
                     no Save/Send (it never authors the supplier's buildup). -->
                <button type="button" class="bp-btn-outline flex-1" (click)="cancel.emit()">Close</button>
              } @else if (itemMode()) {
                <!-- No Save button — the estimate autosaves on a debounce. -->
                <div class="flex-1 flex items-center gap-1.5 text-sm opacity-70">
                  <lucide-icon [name]="saving() ? 'loader' : 'circle-check'" [size]="14" [class.animate-spin]="saving()" />
                  {{ saving() ? 'Saving…' : 'All changes saved' }}
                </div>
              } @else {
                <button type="button" class="bp-btn-outline" [disabled]="saving()" (click)="cancel.emit()">Cancel</button>
                <button type="button" class="bp-btn-outline flex-1" [class.bp-demo-hl]="demoField() === 'save'" [disabled]="saving() || !loaded()" (click)="save(false)">{{ saving() ? 'Saving…' : 'Save draft' }}</button>
                <button type="button" class="bp-btn-grad flex-1" [class.bp-demo-hl]="demoField() === 'save'" [disabled]="saving() || !loaded()" (click)="openSend()">
                  <lucide-icon name="circle-dollar-sign" [size]="16" /> Send New Cost
                </button>
              }
            </div>
          </div>

          <!-- RIGHT: a selected component's card, else the item's own preview
               card (editable in place when the item header is selected). Absent
               entirely when there's nothing to show — the estimate goes full-width. -->
          @if (showRightRail()) {
          <!-- Selected-component editor — a centred dialog (was the right rail). -->
          <div class="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" (click)="selectedRowK.set(null)">
          <div class="w-full max-w-md" (click)="$event.stopPropagation()">
            @if (selectedRow(); as sr) {
              <div class="bp-card p-4">
                <div class="mb-3 flex items-start justify-between gap-2">
                  <h3 class="bp-list-title min-w-0 truncate">{{ sr.name || 'New component' }}</h3>
                  <button type="button" class="bp-itemprev-close" title="Close" aria-label="Close" (click)="selectedRowK.set(null)">
                    <lucide-icon name="x" [size]="14" />
                  </button>
                </div>

                @if (sr.image) {
                  <img class="bp-itemprev-img" [src]="sr.image" [alt]="sr.name" />
                  <button type="button" class="mt-2 bp-body-small text-secondary hover:text-danger" (click)="clearImage(sr)">Remove image</button>
                } @else {
                  <button type="button" class="bp-itemprev-img bp-itemprev-img--empty flex-col gap-1 hover:bg-fill" (click)="imgInput.click()">
                    <lucide-icon name="upload" [size]="22" [strokeWidth]="1.5" />
                    <span class="bp-caption">Add image</span>
                  </button>
                  <input #imgInput type="file" accept="image/*" class="hidden" (change)="onPickImage(sr, $event)" />
                }

                <div class="mt-3 flex items-baseline gap-1.5">
                  @if (sr.cost != null) {
                    <span class="bp-price-large">£{{ sr.cost | number: '1.0-0' }}</span>
                    @if (sr.unit) { <span class="bp-meta">/ {{ sr.unit }}</span> }
                  } @else { <span class="bp-caption">No cost yet</span> }
                </div>

                <div class="mt-3 border-t border-hairline pt-3">
                  <span class="bp-field-label">Description</span>
                  <textarea rows="4" class="bp-store-textarea mt-1 w-full" placeholder="Describe this component…" [ngModel]="sr.description" (ngModelChange)="sr.description = $event"></textarea>
                </div>

                <p class="bp-caption mt-3">Saved with the estimate when you Save.</p>
              </div>
            } @else if (previewItem(); as pi) {
              <!-- Item preview hidden for now — will be a Quick View dialog like
                   the marketplace (flip showItemPreview to restore). -->
              @if (showPreview() && showItemPreview) {
                <!-- Click the card to edit (same as the inbox); the base row in
                     the grid still selects it too. -->
                <div class="bp-card p-4" [class.cursor-pointer]="!parentSelected()" [attr.title]="parentSelected() ? null : 'Click to edit'" (click)="selectParent()">
                  <app-item-preview [item]="pi" [categoryName]="previewLine()?.categoryName ?? null"
                                    [showStoreLink]="false" [showFromPrefix]="false" descriptionLabel="Item description"
                                    [collapsible]="true"
                                    [lineTotal]="withMargin()"
                                    [clientDescription]="previewLine()?.quoteDescription ?? null"
                                    [details]="parentDetails()" [detailsEditable]="true"
                                    [itemized]="itemizedRows()"
                                    [currencyCode]="previewLine()?.supplierCurrency ?? null"
                                    [editable]="parentSelected()"
                                    (nameChange)="parentName.set($event)" (descChange)="parentDesc.set($event)" (servicesChange)="parentServices.set($event)"
                                    (detailsChange)="parentDetails.set($event)"
                                    closeIcon="eye" closeLabel="Hide preview" (closed)="showPreview.set(false)" />
                  @if (parentSelected()) {
                    <div class="mt-4 flex gap-2.5 border-t border-hairline pt-4">
                      <button type="button" class="bp-btn-outline flex-1" (click)="$event.stopPropagation(); cancelParentEdit()">Cancel</button>
                      <button type="button" class="bp-btn-grad flex-1" [disabled]="saving() || !loaded()" (click)="$event.stopPropagation(); saveParentEdit()">{{ saving() ? 'Saving…' : 'Save' }}</button>
                    </div>
                  }
                </div>
              } @else if (showItemPreview) {
                <div class="flex justify-end">
                  <button type="button" class="bp-itemprev-close" title="Show item preview" aria-label="Show item preview" (click)="showPreview.set(true)">
                    <lucide-icon name="eye" [size]="14" />
                  </button>
                </div>
              }
            }
          </div>
          </div>
          }
        </div>
    </div>

    <!-- Explore picker — the shared shuttle: browse the component library on
         the left, click to add it to the estimate (shown on the right). -->
    @if (exploring()) {
      <div class="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" (click)="exploring.set(false)">
        <div class="bp-card flex max-h-[88vh] w-full max-w-4xl flex-col p-6" (click)="$event.stopPropagation()">
          <div class="mb-3 flex items-start justify-between">
            <h3 class="bp-card-title text-lg">Explore your components</h3>
            <button type="button" class="text-muted hover:text-text" aria-label="Close" (click)="exploring.set(false)"><lucide-icon name="x" [size]="18" /></button>
          </div>
          <app-shuttle
            [available]="shuttleAvailable()"
            [picks]="shuttlePicks()"
            [initialCat]="exploreCatName()"
            leftPlaceholder="Filter components…"
            rightTitle="On this estimate"
            emptyLeft="No saved components yet — add new ones with “Add component”."
            emptyRight="Click components on the left to add them to the estimate."
            (add)="onShuttleAdd($event)"
            (remove)="onShuttleRemove($event)"
            (qtyChange)="onShuttleQty($event)" />
          <div class="mt-4 flex justify-end">
            <button type="button" class="bp-btn-grad" (click)="exploring.set(false)">Done</button>
          </div>
        </div>
      </div>
    }

    <!-- Send quote — confirm the breakdown the agent will see, then send. -->
    @if (sendConfirm()) {
      <div class="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" (click)="sendConfirm.set(false)">
        <div class="bp-card w-full max-w-md p-6" (click)="$event.stopPropagation()">
          <h3 class="bp-card-title text-lg">Send New Cost</h3>
          <p class="bp-body-small mt-1 text-secondary">This is the new cost the agent will see for <span class="font-medium text-text">{{ itemName() }}</span>. Adjust it if you need to.</p>
          <div class="mt-4 flex items-baseline justify-between gap-2">
            <span class="bp-list-title">New cost</span>
            <div class="flex items-baseline gap-1 rounded-[var(--radius-field)] border border-hairline bg-surface px-2.5 py-1 focus-within:border-accent">
              <span class="bp-price-large">£</span>
              <input type="number" min="0" class="bp-price-large w-32 border-0 bg-transparent p-0 text-right tabular-nums outline-none focus:ring-0" [ngModel]="sendPrice()" (ngModelChange)="sendPrice.set($event)" />
            </div>
          </div>
          <div class="mt-5 flex items-center gap-2">
            <button type="button" class="bp-btn-outline flex-1" [disabled]="saving()" (click)="sendConfirm.set(false)">Cancel</button>
            <button type="button" class="bp-btn-grad flex-1" [disabled]="saving() || !loaded()" (click)="confirmSend()">
              <lucide-icon name="circle-dollar-sign" [size]="16" /> {{ saving() ? 'Sending…' : 'Send New Cost' }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class CustomizeDialogComponent implements OnInit, OnDestroy {
  private readonly catalogue = inject(CatalogueService);
  private readonly projects = inject(ProjectService);
  private readonly store = inject(StoreItemService);
  private readonly api = inject(ApiService);
  // Build-up component units come from the SAME item codelists (Liam 2026-11-11):
  // the simple item units (each / per guest / platter) plus the TIME granularities
  // (time_unit) and SIZES (size) — the two unit-driven axes items expose. The
  // abstract 'time'/'size' item_unit entries are dropped: a component picks the
  // concrete granularity/size (e.g. 'day', 'large').
  private readonly unitsRes = this.api.getResource<{ code: string; label: string }[]>('/api/codelists/item_unit/values');
  private readonly timeUnitsRes = this.api.getResource<{ code: string; label: string }[]>('/api/codelists/time_unit/values');
  private readonly sizesRes = this.api.getResource<{ code: string; label: string }[]>('/api/codelists/size/values');
  // Grouped for the <optgroup> hierarchy: Unit · Time · Size (Liam 2026-11-11).
  protected readonly unitGroups = computed(() => [
    { label: 'Unit', items: (this.unitsRes.value() ?? []).filter((u) => u.code !== 'time' && u.code !== 'size') },
    { label: 'Time', items: this.timeUnitsRes.value() ?? [] },
    { label: 'Size', items: this.sizesRes.value() ?? [] },
  ].filter((g) => g.items.length));

  // Project mode (default): customize a project line. Item mode: build up a
  // catalogue item — pass [itemId] instead of projectId/lineId.
  readonly projectId = input<string>('');
  readonly lineId = input<string>('');
  /** pV2-BUILDUP-03 — when set, the buildup targets a catalogue ITEM (store
   *  side) instead of a project line. Hides the project-only chrome. */
  readonly itemId = input<string | null>(null);
  protected readonly itemMode = computed(() => !!this.itemId());
  readonly itemName = input<string>('');
  /** Rendered inline as a first-class tab (Estimate) — hide the "Back to
   *  conversation" chrome so it doesn't read as a modal. */
  readonly embedded = input<boolean>(false);
  /** The host supplies its own page-hero (e.g. the Set Build child-estimate
   *  drawer) — hide this dialog's own header entirely. */
  readonly chromeless = input<boolean>(false);
  /** The line's ORIGINAL price (price_ref) — shown as "Original" in the header. */
  readonly originalPrice = input<number | null>(null);
  /** The line's CURRENT (possibly negotiated) total — the base is seeded so that
   *  base + upgrades = this, so opening Customize reflects the current price
   *  (not the original) and never double-counts saved components. */
  readonly currentPrice = input<number | null>(null);
  /** The line's per-unit rate + qty + unit — lets the base row rescale by head
   *  count (falls back to a flat originalPrice when the unit rate is unknown). */
  readonly baseUnitPrice = input<number | null>(null);
  readonly baseUnit = input<string | null>(null);
  readonly baseQuantity = input<number | null>(null);
  /** The item's own category — the base row folds in as row-0 of this card. */
  readonly baseCategoryId = input<string | null>(null);
  /** The line being customized, as a quote line — mapped to the same preview
   *  card the final quote renders (right rail: photo + description). */
  readonly previewLine = input<QuoteLine | null>(null);
  readonly saved = output<void>();
  readonly cancel = output<void>();
  /** Draft saved (stay open) — the inbox reloads the thread so the header's
   *  revised total refreshes without closing the estimate. */
  readonly changed = output<void>();
  /** Send New Cost — the confirmed total to send the agent as a new-cost
   *  proposal (the inbox posts the negotiation move). */
  readonly sendCost = output<number>();
  /** pV2-BUILDUP-03 — the live estimate total, emitted as it changes so an
   *  embedding host (item-edit Estimate tab / Set Build drawer) can mirror it
   *  in its own hero without reaching into the dialog. */
  readonly totalChange = output<number>();

  protected readonly showPreview = signal(true);
  /** Item preview hidden for now (a Quick View dialog replaces it, like the
   *  marketplace). Flip to true to restore the inline preview. */
  protected readonly showItemPreview = false;
  /** The "Explore components" picker (browse the saved library, click to add). */
  protected readonly exploring = signal(false);
  /** The "Send New Cost" confirmation — the supplier confirms (and can tweak)
   *  the final total the agent will see, then it goes out as a new-cost proposal. */
  protected readonly sendConfirm = signal(false);
  protected readonly sendPrice = signal<number | null>(null);
  protected openSend(): void { this.sendPrice.set(this.withMargin()); this.sendConfirm.set(true); }
  /** The line mapped to the marketplace preview's CatalogueItem shape. */
  protected readonly previewItem = computed<CatalogueItem | null>(() => {
    const l = this.previewLine();
    if (!l) return null;
    const base = quoteLineToCatalogueItem(l);
    // Reflect the supplier's edited name/description/services on the card live.
    return { ...base, name: this.parentName() || base.name, description: this.parentDesc() || base.description, installDescription: this.parentServices() || base.installDescription };
  });
  protected readonly categories = signal<CategoryInfo[]>([]);
  protected readonly myComponents = signal<MyComponent[]>([]);
  protected readonly query = signal('');
  protected readonly rows = signal<Row[]>([]);
  /** pV2-INTENT-02 #4 — the agency's client-facing, read-only view (no authoring). */
  protected readonly readOnly = signal(false);
  /** The component row selected in the table — its card shows in the right rail. */
  protected readonly selectedRowK = signal<number | null>(null);
  protected readonly selectedRow = computed(() => this.rows().find((r) => r._k === this.selectedRowK()) ?? null);
  /** Right rail is only present when it has something to show — a selected
   *  component's editor, or the item preview (while `showItemPreview` is on).
   *  Otherwise the estimate takes the full width (no empty 320px column). */
  protected readonly showRightRail = computed(() =>
    this.selectedRow() != null || (this.showItemPreview && this.previewItem() != null),
  );
  /** Clicking the header selects the PARENT item — the right rail becomes the
   *  editor for the item's final name + description (what the agent sees). */
  protected readonly parentSelected = signal(false);
  protected readonly parentName = signal('');
  protected readonly parentDesc = signal('');
  protected readonly parentServices = signal('');
  /** The item's free-text Details, editable in the card like the inbox. */
  protected readonly parentDetails = linkedSignal(() => this.previewLine()?.details ?? '');
  /** Snapshot of the four item fields when edit opens, so Cancel can revert. */
  private parentSnap: { name: string; desc: string; services: string; details: string } | null = null;
  /** Enter edit on the item card: snapshot once (re-clicks while editing must not
   *  clobber it), select the parent, show the preview. */
  protected selectParent(): void {
    if (!this.parentSelected()) {
      this.parentSnap = { name: this.parentName(), desc: this.parentDesc(), services: this.parentServices(), details: this.parentDetails() };
    }
    this.parentSelected.set(true); this.selectedRowK.set(null); this.showPreview.set(true);
  }
  /** Cancel item-card edit — revert to the snapshot, close edit. */
  protected cancelParentEdit(): void {
    if (this.parentSnap) {
      this.parentName.set(this.parentSnap.name); this.parentDesc.set(this.parentSnap.desc);
      this.parentServices.set(this.parentSnap.services); this.parentDetails.set(this.parentSnap.details);
    }
    this.parentSnap = null; this.parentSelected.set(false);
  }
  /** Save item-card edit — persist the buildup (incl. the item text), close edit. */
  protected saveParentEdit(): void { this.parentSnap = null; this.parentSelected.set(false); this.save(false); }
  protected readonly saving = signal(false);
  /** True once the components have loaded from the server. Save is blocked until
   *  then, so a failed/incomplete load can't send an empty reconcile that
   *  soft-deletes every existing component. */
  protected readonly loaded = signal(false);
  /** The line margin (%), saved on the parent, seeded from the org default.
   *  Revised price = cost + this margin, derived live (no Apply step). */
  protected readonly margin = signal<number | null>(0);

  // ── Autosave (item mode only) ──────────────────────────────────────────────
  // The item-editor estimate has no Save button: edits persist on a debounce
  // (Liam 2026-11-11). Project mode keeps its explicit Save-draft / Send-cost
  // flow — a supplier proposal is a deliberate act, not a keystroke.
  private _autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  /** Content signature of the last-persisted state (null until first load
   *  settles). Excludes row ids, so the post-save id-stamp can't re-trigger. */
  private _lastSavedKey: string | null = null;
  /** Fingerprint the editable content (NOT ids) so we only save on real edits. */
  private autosaveKey(): string {
    const body = this.rows()
      .filter((r) => r.name.trim())
      .map((r) => [r.name.trim(), r.cost, r.qty, r.unit, r.categoryId, r.included, r.description ?? '',
        r.image ? r.image.length + ':' + r.image.slice(0, 48) : '']);
    return JSON.stringify([body, this.parentName().trim(), this.parentDesc().trim(), this.parentServices().trim()]);
  }
  private readonly _autosave = effect(() => {
    const key = this.autosaveKey();   // tracks rows + parent name/desc/services
    const busy = this.saving();        // re-evaluate once an in-flight save ends
    if (!this.itemMode() || !this.loaded()) return;
    if (this._lastSavedKey === null) { this._lastSavedKey = key; return; } // settle initial load
    if (busy || key === this._lastSavedKey) return;
    if (this._autosaveTimer) clearTimeout(this._autosaveTimer);
    this._autosaveTimer = setTimeout(() => this.flushAutosave(), 700);
  });
  private flushAutosave(): void {
    this._autosaveTimer = null;
    if (!this.itemMode() || !this.loaded() || this.saving()) return;
    if (this.autosaveKey() === this._lastSavedKey) return;
    this.save(false);
  }
  /** Mirror the live total to an embedding host as it changes (only once loaded,
   *  so we don't emit the transient pre-load zero). */
  private readonly _emitTotal = effect(() => {
    const total = this.withMargin();
    if (this.loaded()) this.totalChange.emit(total);
  });
  ngOnDestroy(): void {
    if (this._autosaveTimer) { clearTimeout(this._autosaveTimer); this._autosaveTimer = null; }
    // Persist a pending edit on close — buildComponents() captures rows
    // synchronously, so the request completes even as this dialog tears down.
    if (this.itemMode() && this.loaded() && !this.saving() && this.autosaveKey() !== this._lastSavedKey) this.save(false);
  }

  /** Left-rail category filter (null = all). */
  protected readonly catFilter = signal<string | null>(null);
  protected readonly filteredComponents = computed(() => {
    const q = this.query().trim().toLowerCase();
    const cf = this.catFilter();
    return this.myComponents().filter((c) =>
      (!q || c.name.toLowerCase().includes(q)) && (cf === null || c.category_id === cf)
    );
  });
  /** The reusable components grouped into category bands (first-appearance
   *  order) — mirrors the table's banding so the left list reads the same. */
  protected readonly componentGroups = computed(() => {
    const groups: { categoryId: string | null; name: string; items: MyComponent[] }[] = [];
    const idx = new Map<string | null, { categoryId: string | null; name: string; items: MyComponent[] }>();
    for (const c of this.filteredComponents()) {
      let g = idx.get(c.category_id);
      if (!g) { g = { categoryId: c.category_id, name: this.catName(c.category_id), items: [] }; idx.set(c.category_id, g); groups.push(g); }
      g.items.push(c);
    }
    return groups;
  });
  /** Rows grouped into category bands (with per-band subtotal). */
  protected readonly rowGroups = computed(() => {
    const groups: { categoryId: string | null; rows: Row[]; total: number }[] = [];
    const idx = new Map<string | null, { categoryId: string | null; rows: Row[]; total: number }>();
    for (const r of this.rows()) {
      let g = idx.get(r.categoryId);
      if (!g) { g = { categoryId: r.categoryId, rows: [], total: 0 }; idx.set(r.categoryId, g); groups.push(g); }
      g.rows.push(r);
      if (r.name.trim() && r.included) g.total += this.lineTotal(r);
    }
    return groups;
  });
  protected filledCount(): number { return this.rows().filter((r) => r.name.trim() && r.included).length; }
  /** The £ base percentage lines compute against — the sum of the fixed-£
   *  component lines only (% lines and the item base excluded). Option 1. */
  protected readonly componentsSubtotal = computed(() =>
    estimateSubtotal(this.rows().filter((r) => r.name.trim()))
  );
  protected readonly costTotal = computed(() =>
    this.rows().reduce((s, r) => s + (r.name.trim() && r.included ? this.lineTotal(r) : 0), 0)
  );
  /** Revised (client) price = rolled-up cost + the line margin. Derived live. */
  /** Include the item's own base price in the revised total (default on).
   *  On = AUGMENT (base + customizations); off = DECOMPOSE (rebuild from parts,
   *  the pre-fix behaviour). Not yet persisted — resets to on each open. */
  protected readonly includeBase = signal(true);
  /** The base = the item itself as row-0 (a "project component"): editable
   *  cost (per-unit rate) / qty / unit. The rate is the STORED per-unit base
   *  cost (price_ref), copied from the item at clone. It seeds from that value
   *  and is otherwise ONLY changed by the user — there is deliberately NO logic
   *  that re-derives it (a re-derivation was the base-cost-drift sev1). Persisted
   *  straight back to price_ref on save, so a reopen reads the same number. */
  protected readonly baseRate = linkedSignal(() => this.baseUnitPrice());
  protected readonly baseQty = linkedSignal(() => this.baseQuantity() ?? 1);
  protected readonly baseUnitDraft = linkedSignal(() => this.baseUnit());
  /** The base cost that seeds the buildup (0 when excluded). Uses the per-unit
   *  rate × the (editable) head count when known, else a flat total. */
  protected readonly baseCost = computed(() => {
    if (!this.includeBase()) return 0;
    const r = this.baseRate();
    return r != null ? r * Math.max(1, Number(this.baseQty()) || 1) : (this.originalPrice() ?? 0);
  });
  /** Margin £ on the customizations only — the base keeps its already-quoted
   *  price and is NOT re-margined. */
  protected readonly marginAmount = computed(() => Math.round(this.costTotal() * ((Number(this.margin()) || 0) / 100)));
  /** Revised = base (flat) + customizations + their margin. Base is preserved,
   *  never overwritten, so customizing augments instead of zeroing the price. */
  protected readonly withMargin = computed(() => revisedFromParts(this.baseCost(), this.costTotal(), Number(this.margin()) || 0));
  /** The derived Itemized rows shown live in the preview: the item leads, then
   *  each included component (name/qty/unit only). Mirrors `lineItemized` for the
   *  read-only surfaces so Customize and the inbox/rail match. */
  protected readonly itemizedRows = computed<ItemizedRow[]>(() => {
    const rows: ItemizedRow[] = [];
    if (this.originalPrice() != null) {
      rows.push({ name: this.parentName() || this.itemName(), qty: Number(this.baseQty()) || 1, unit: this.baseUnitDraft(), lead: true });
    }
    for (const r of this.rows()) {
      if (r.included && r.name.trim()) rows.push({ name: r.name.trim(), qty: Number(r.qty) || 1, unit: r.unit });
    }
    return rows;
  });
  protected catName(id: string | null): string {
    return id ? (this.categories().find((c) => c.id === id)?.name ?? 'Category') : 'Uncategorised';
  }
  /** The category's icon — same one the final quote renders on its cards. */
  protected catIcon(id: string | null): string {
    return (id ? this.categories().find((c) => c.id === id)?.iconName : null) || 'folder-open';
  }
  /** Category collapse — mirrors the final quote: track COLLAPSED so new
   *  categories default open. Chevron on the category card toggles it. */
  protected readonly collapsedCats = signal<ReadonlySet<string>>(new Set());
  protected isCatOpen(id: string | null): boolean { return !this.collapsedCats().has(id ?? '__null'); }
  protected toggleCat(id: string | null): void {
    const key = id ?? '__null';
    this.collapsedCats.update((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key); else n.add(key);
      return n;
    });
  }

  ngOnInit(): void {
    // Component categories = the children of the top-level "Component" category
    // (Liam 2026-11-11): Provisions / Materials / Labor / Insurance, etc. — a
    // dedicated cost-group taxonomy, admin-editable in Settings ▸ Categories,
    // kept out of the buyer-facing catalogue. Falls back to empty if absent.
    void this.catalogue.componentCategories().then((cs) => this.categories.set(cs)).catch(() => {});
    this.projects.listMyComponents().subscribe({ next: (cs) => this.myComponents.set(cs), error: () => {} });
    const load$ = this.itemMode()
      ? this.store.getComponents(this.itemId()!)
      : this.projects.getComponents(this.projectId(), this.lineId());
    load$.subscribe({
      next: (res) => {
        this.readOnly.set(!!(res as { readOnly?: boolean }).readOnly);
        const rows = res.components.map((c) => this.rowFrom(c));
        this.rows.set(rows.length ? rows : [this.blank()]);
        // Line margin: the saved value, else the supplier org default, else 20%.
        // Margin is ignored in item mode for now (assumed built into the
        // component costs) — force 0, no control. Project mode keeps its seed.
        this.margin.set(this.itemMode() ? 0 : (res.marginPct ?? res.defaultMarginPct ?? 20));
        // The parent item's editable name + description + services.
        this.parentName.set(res.parentName || this.itemName());
        this.parentDesc.set(res.parentDescription ?? '');
        this.parentServices.set(res.parentServices ?? '');
        // NB: the base rate is NOT re-derived here. It is the stored price_ref
        // (see `baseRate`), copied at clone and only ever changed by the user —
        // re-deriving it from current − upgrades was the base-cost-drift sev1.
        this.loaded.set(true);
      },
      // Load failed → leave `loaded` false so Save stays blocked (never wipe).
      error: () => this.rows.set([this.blank()]),
    });
    // Offer the demo (project mode only) when there's a base to build on.
    if (!this.itemMode() && this.originalPrice() != null && this.baseCategoryId() != null && !this.demoSuppressed()) {
      this.coachPhase.set('ask');
    }
  }

  private mk(r: Omit<Row, '_k'>): Row { return { ...r, _k: RUID++ }; }
  /** Map a stored child → a row (coerce NUMERIC strings to numbers). */
  private rowFrom(c: { id: string; name: string; base_price: number | null; quantity: number; unit: string | null; category_id: string | null; selection_type: string; description?: string | null; image_url?: string | null }): Row {
    return this.mk({
      id: c.id, name: c.name, cost: c.base_price == null ? null : Number(c.base_price),
      qty: c.quantity, unit: c.unit, categoryId: c.category_id, included: c.selection_type === 'selected',
      description: c.description ?? null, image: c.image_url ?? null,
    });
  }
  /** A row's £ total. A % row (unit='%') takes its cost as a percentage of the
   *  fixed-£ components subtotal (option 1); otherwise cost × qty. */
  protected lineTotal(r: Row): number { return estimateLineTotal(r, this.componentsSubtotal()); }
  private blank(): Row {
    return this.mk({ id: null, name: '', cost: null, qty: 1, unit: null, categoryId: this.lastCategory(), included: true, description: null, image: null });
  }
  private lastCategory(): string | null {
    const rs = this.rows();
    return rs.length ? rs[rs.length - 1].categoryId : null;
  }
  /** Category change re-triggers the signal so the banding recomputes. */
  protected setCategory(r: Row, val: string | null): void {
    r.categoryId = val || null;
    this.rows.set([...this.rows()]);
  }
  protected addRow(): void { this.rows.set([...this.rows(), this.blank()]); }
  /** Add a blank row pre-set to a category (or null → the Extras card). */
  protected addRowIn(catId: string | null): void {
    this.rows.set([...this.rows(), this.mk({ id: null, name: '', cost: null, qty: 1, unit: null, categoryId: catId, included: true, description: null, image: null })]);
  }
  /** The category cards to render: real categories first, then an always-present
   *  "Extras" card (the null-category bucket) that houses the margin + the
   *  un-filtered add. */
  protected readonly displayGroups = computed(() => {
    const groups = this.rowGroups();
    const real = groups.filter((g) => g.categoryId != null).map((g) => ({ ...g, isExtras: false }));
    // Ensure the item's own category card exists even before any component is
    // added — the base row folds in as row-0 of it.
    const baseCat = this.baseCategoryId();
    if (baseCat != null && !real.some((g) => g.categoryId === baseCat)) {
      real.unshift({ categoryId: baseCat, rows: [], total: 0, isExtras: false });
    }
    const nul = groups.find((g) => g.categoryId == null);
    const nulRows = nul?.rows ?? [];
    if (this.itemMode()) {
      // Item mode has no margin/Extras card and no base card, so the uncategorised
      // bucket must render as a NORMAL card — otherwise a fresh item (its one blank
      // row is uncategorised) gets zero cards and the estimate shows blank, with no
      // way to even add a component. Include it when it holds rows, or when there
      // are no other cards (fresh item), so we don't leave a stray empty
      // "Uncategorised" card once real category cards exist.
      if (nulRows.length || real.length === 0) {
        return [...real, { categoryId: null as string | null, rows: nulRows, total: nul?.total ?? 0, isExtras: false }];
      }
      return real;
    }
    return [...real, { categoryId: null as string | null, rows: nulRows, total: nul?.total ?? 0, isExtras: true }];
  });
  /** The cards actually rendered — Extras (margin editor + uncategorised) is
   *  HIDDEN for now (Liam 2026-08-31); margin still applies at its default. */
  protected readonly cardGroups = computed(() => this.displayGroups().filter((g) => !g.isExtras));
  /** The "Fees" cost-group (the overhead card). A Subtotal is drawn above it so
   *  fees read as applied on top of the component subtotal (project-quote style). */
  protected readonly feesCategoryId = computed(() =>
    this.categories().find((c) => c.name.trim().toLowerCase() === 'fees')?.id ?? null
  );
  private readonly feesTotal = computed(() => {
    const id = this.feesCategoryId();
    if (id == null) return 0;
    return this.rows().reduce((s, r) => s + (r.name.trim() && r.categoryId === id ? this.lineTotal(r) : 0), 0);
  });
  /** Everything above the Fees card = total − fees. */
  protected readonly subtotalBeforeFees = computed(() => this.withMargin() - this.feesTotal());
  /** `{key}` substitutions for the Customize teaching coachmark — the specific
   *  item's numbers, so the bubble explains the base with real values. */
  protected readonly coachVars = computed(() => ({
    item: this.parentName() || 'this item',
    rate: '£' + (Number(this.baseRate()) || 0),
    unit: this.baseUnitDraft() || 'unit',
    qty: String(this.baseQty()),
    total: '£' + Math.round(this.baseCost()).toLocaleString('en-GB'),
  }));

  // ── Customize demo wizard — opt-in "want me to show you?" → a self-running
  //    example that adds an Insurance line, fills its fields, shows Include's
  //    effect on the total, then removes the demo line (no side effects). ─────
  protected readonly coachPhase = signal<'ask' | 'run' | 'off'>('off');
  protected readonly demoStep = signal(0);
  /** The demo builds up TWO example lines (Insurance, then a Project Manager);
   *  `row` on each step indexes into this list so the glow follows the right one. */
  private readonly demoRowKs = signal<number[]>([]);
  private readonly DEMO_KEY = 'bp-coachmark:customize:demo';
  private static readonly DEMO_STEPS: { text: string; field: string | null; apply: string | null; row: number | null }[] = [
    { text: "Why don't we add 'Cancellation Insurance'? Give the new line a name.", field: 'name', apply: 'ins-name', row: 0 },
    { text: "Insurance is a one-time £200 charge — so enter 200 in Cost.", field: 'cost', apply: 'ins-cost', row: 0 },
    { text: "Enter Qty 1, and you can leave the unit empty. Now let's add another line.", field: 'qty', apply: 'ins-qty', row: 0 },
    { text: "Add a Project Manager for 2 days to support the project — £200 a day, Qty 2, unit 'day'. That's £400.", field: 'name', apply: 'add-pm', row: 1 },
    { text: "The Include tick offers it to the client and counts it toward the total — watch the Revised go up.", field: 'inc', apply: 'include', row: 1 },
    { text: "Happy with it? Save draft to keep tweaking, or Send new cost for the client to accept.", field: 'save', apply: null, row: null },
  ];
  protected readonly demoCount = CustomizeDialogComponent.DEMO_STEPS.length;
  protected demoText(): string { return CustomizeDialogComponent.DEMO_STEPS[this.demoStep()]?.text ?? ''; }
  protected demoField(): string | null {
    return this.coachPhase() === 'run' ? (CustomizeDialogComponent.DEMO_STEPS[this.demoStep()]?.field ?? null) : null;
  }
  protected isLastStep(): boolean { return this.demoStep() >= this.demoCount - 1; }
  /** The demo row the CURRENT step is acting on (so only it glows). */
  private currentDemoRowK(): number | null {
    const idx = CustomizeDialogComponent.DEMO_STEPS[this.demoStep()]?.row;
    return idx == null ? null : (this.demoRowKs()[idx] ?? null);
  }
  protected isDemoRow(r: Row): boolean { return this.currentDemoRowK() === r._k; }
  protected demoHl(r: Row, field: string): boolean { return this.isDemoRow(r) && this.demoField() === field; }
  private demoSuppressed(): boolean { try { return localStorage.getItem(this.DEMO_KEY) === '1'; } catch { return false; } }

  protected startDemo(): void {
    if (this.baseCategoryId() == null) { this.dismissDemo(); return; }
    const row = this.mk({ id: null, name: '', cost: null, qty: 1, unit: null, categoryId: this.baseCategoryId(), included: true, description: null, image: null });
    this.demoRowKs.set([row._k]);
    this.rows.set([...this.rows(), row]);
    this.coachPhase.set('run');
    this.demoStep.set(0);
    this.applyDemoStep(0);
  }
  protected demoNext(): void {
    if (this.isLastStep()) { this.finishDemo(); return; }
    const next = this.demoStep() + 1;
    this.demoStep.set(next);
    this.applyDemoStep(next);
  }
  protected dismissDemo(): void {
    this.coachPhase.set('off');
    try { localStorage.setItem(this.DEMO_KEY, '1'); } catch { /* private mode */ }
  }
  /** "Show me around" — force the demo back on (clears any prior "No thanks"). */
  protected replayDemo(): void {
    try { localStorage.removeItem(this.DEMO_KEY); } catch { /* private mode */ }
    this.demoStep.set(0);
    this.coachPhase.set('ask');
  }
  private finishDemo(): void {
    // The demo lines were a demonstration — remove them both.
    for (const k of this.demoRowKs()) { const r = this.rows().find((x) => x._k === k); if (r) this.removeRow(r); }
    this.demoRowKs.set([]);
    // Don't suppress on finish — the opt-in returns next open (only "No thanks"
    // permanently hides it).
    this.coachPhase.set('off');
  }
  private applyDemoStep(step: number): void {
    const r0 = this.rows().find((x) => x._k === this.demoRowKs()[0]);
    switch (CustomizeDialogComponent.DEMO_STEPS[step]?.apply) {
      case 'ins-name': if (r0) r0.name = 'Cancellation Insurance'; break;
      case 'ins-cost': if (r0) r0.cost = 200; break;
      case 'ins-qty': if (r0) { r0.qty = 1; r0.unit = null; } break;
      case 'add-pm': {
        // Second example line: a 2-day Project Manager (£200/day × 2 = £400).
        const pm = this.mk({ id: null, name: 'Project Manager', cost: 200, qty: 2, unit: 'day', categoryId: this.baseCategoryId(), included: true, description: null, image: null });
        this.demoRowKs.set([...this.demoRowKs(), pm._k]);
        this.rows.set([...this.rows(), pm]);
        return; // rows already re-set
      }
      case 'include': for (const k of this.demoRowKs()) { const r = this.rows().find((x) => x._k === k); if (r) r.included = true; } break;
    }
    this.rows.set([...this.rows()]);
  }

  /** A category card's displayed total: Extras = the margin; the item's own
   *  category also adds the base row; others = just their component rows. */
  protected catCardTotal(grp: { categoryId: string | null; total: number; isExtras: boolean }): number {
    if (grp.isExtras) return this.marginAmount();
    return grp.total + (grp.categoryId === this.baseCategoryId() ? this.baseCost() : 0);
  }
  /** Is this the item's own category card (where the base row folds in)? */
  protected isBaseCat(categoryId: string | null): boolean {
    return this.originalPrice() != null && categoryId === this.baseCategoryId();
  }
  protected removeRow(r: Row): void {
    if (this.selectedRowK() === r._k) this.selectedRowK.set(null);
    const next = this.rows().filter((x) => x._k !== r._k);
    this.rows.set(next.length ? next : [this.blank()]);
  }
  /** Select a row → its card fills the right rail (add a description/image). */
  protected selectRow(r: Row): void { this.selectedRowK.set(r._k); this.parentSelected.set(false); }
  /** Read a picked image into a data URL held on the row (client-only draft). */
  protected onPickImage(r: Row, ev: Event): void {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { r.image = reader.result as string; this.rows.set([...this.rows()]); };
    reader.readAsDataURL(file);
  }
  protected clearImage(r: Row): void { r.image = null; this.rows.set([...this.rows()]); }
  // ── Explore shuttle adapters (library ⇄ shuttle, estimate rows ⇄ picks) ──
  /** When Explore is opened from a category card, its id scopes the library to
   *  that category; null (the Extras card / global) shows everything. */
  protected readonly exploreCatId = signal<string | null>(null);
  protected openExplore(catId: string | null): void { this.exploreCatId.set(catId); this.exploring.set(true); }
  /** The launched category's NAME — seeds the shuttle's filter (still switchable). */
  protected readonly exploreCatName = computed(() => { const id = this.exploreCatId(); return id ? this.catName(id) : null; });
  /** The FULL library for the shuttle (the shuttle's dropdown filters it). */
  protected readonly shuttleAvailable = computed<ShuttleItem[]>(() =>
    this.myComponents().map((c) => ({
      id: c.id, name: c.name,
      price: c.base_price == null ? null : Number(c.base_price),
      groupName: this.catName(c.category_id),
    }))
  );
  protected readonly shuttlePicks = computed<ShuttlePick[]>(() =>
    this.rows().filter((r) => r.name.trim()).map((r) => ({
      id: String(r._k), name: r.name, cost: r.cost, qty: r.qty,
      groupName: this.catName(r.categoryId),
    }))
  );
  protected onShuttleAdd(si: ShuttleItem): void {
    const c = this.myComponents().find((x) => x.id === si.id);
    if (c) this.addFromComponent(c);
  }
  protected onShuttleRemove(id: string): void {
    const r = this.rows().find((x) => String(x._k) === id);
    if (r) this.removeRow(r);
  }
  protected onShuttleQty(e: { id: string; qty: number }): void {
    const r = this.rows().find((x) => String(x._k) === e.id);
    if (r) { r.qty = e.qty; this.rows.set([...this.rows()]); }
  }
  protected addFromComponent(c: MyComponent): void {
    const row = this.mk({ id: null, name: c.name, cost: c.base_price == null ? null : Number(c.base_price), qty: 1, unit: c.unit, categoryId: c.category_id ?? this.lastCategory(), included: true, description: c.description ?? null, image: c.image_url ?? null });
    this.rows.set([...this.rows().filter((r) => r.name.trim()), row]);
  }

  /** The rows as save inputs (named components only). */
  private buildComponents(): ComponentInput[] {
    return this.rows()
      .filter((r) => r.name.trim())
      .map((r) => ({
        id: r.id ?? undefined,
        categoryId: r.categoryId,
        name: r.name.trim(),
        cost: r.cost == null ? null : Number(r.cost),
        unit: r.unit || null,
        quantity: (Number(r.qty) || 1),
        kind: 'estimate',
        included: r.included,
        description: r.description,
        image: r.image,
      }));
  }
  private marginNum(): number | null { return this.margin() == null ? null : Number(this.margin()); }
  /** The parent item's edited name + description, for the save payload. */
  private parentPatch(): { name?: string; description: string | null; services: string | null; details: string | null; quantity?: number; unit?: string | null; unitPrice?: number | null } {
    // The base row is the parent line itself — persist its edited base cost
    // (price_ref) / qty / unit too, but only when that row is shown/editable
    // (originalPrice != null). The base cost is stored, never re-derived.
    const base = this.originalPrice() != null;
    return {
      name: this.parentName().trim() || undefined,
      description: this.parentDesc().trim() || null,
      services: this.parentServices().trim() || null,
      details: this.parentDetails().trim() || null,
      ...(base ? {
        quantity: Math.max(1, Number(this.baseQty()) || 1),
        unit: this.baseUnitDraft() ?? null,
        unitPrice: this.baseRate() == null ? null : Number(this.baseRate()),
      } : {}),
    };
  }

  /** Send New Cost: persist the buildup (no price — the price rides the
   *  proposal), then hand the total to the inbox to post as a new-cost move. */
  protected confirmSend(): void {
    const total = this.sendPrice();
    if (total == null || this.saving() || !this.loaded()) return;
    this.saving.set(true);
    this.projects.saveComponents(this.projectId(), this.lineId(), this.buildComponents(), null, this.marginNum(), this.parentPatch()).subscribe({
      next: () => { this.saving.set(false); this.sendConfirm.set(false); this.sendCost.emit(total); },
      error: () => { this.saving.set(false); },
    });
  }

  /** Save draft — persist the buildup + margin + the current revised price, so
   *  the header's revised refreshes (no proposal message). Stays open. */
  protected save(close: boolean): void {
    if (this.saving() || !this.loaded()) return; // never reconcile before load
    const savedKey = this.autosaveKey(); // snapshot what we're about to persist
    const components = this.buildComponents();
    this.saving.set(true);
    // Item mode persists to the catalogue item (no price/margin — item-level);
    // project mode reconciles the line + the current revised price.
    const save$ = this.itemMode()
      ? this.store.saveComponents(this.itemId()!, components)
      : this.projects.saveComponents(this.projectId(), this.lineId(), components, this.withMargin(), this.marginNum(), this.parentPatch());
    save$.subscribe({
      next: (cs) => {
        this.saving.set(false);
        this._lastSavedKey = savedKey; // mark this content persisted (autosave)
        if (close) { this.saved.emit(); return; }
        // Save (stay open): keep the on-screen ORDER — don't re-sort from the
        // server's created_at (that jumps new rows to the bottom). Just stamp
        // the persisted id onto each row that lacked one (match by name).
        const claimed = new Set<string>();
        const next = this.rows().filter((r) => r.name.trim()).map((r) => {
          if (r.id && cs.some((c) => c.id === r.id)) { claimed.add(r.id); return r; }
          const m = cs.find((c) => !claimed.has(c.id) && c.name === r.name.trim());
          if (m) { claimed.add(m.id); return { ...r, id: m.id }; }
          return r;
        });
        this.rows.set(next.length ? next : [this.blank()]);
        this.projects.listMyComponents().subscribe({ next: (mc) => this.myComponents.set(mc), error: () => {} });
        this.changed.emit(); // refresh the thread header's revised total
      },
      error: () => { this.saving.set(false); },
    });
  }

  /** Persist the current buildup as a draft — used when the parent switches to a
   *  different line so edits aren't lost (save-before-switch). buildComponents()
   *  captures the rows synchronously; the request completes even as this dialog
   *  is torn down and reopened on the new line. No-op if nothing is loaded. */
  saveDraftPublic(): void { this.save(false); }
}
