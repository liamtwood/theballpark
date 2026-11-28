import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { EstimateBreakdown, QuoteLine, groupByCategory, bySupplier, topLines, addonsByParent } from '../../core/projects/project.types';
import { QtyInputComponent } from './qty-input.component';
import { isDeclined, lineCost, unitPrice } from './quote-line.util';

/** pV2-PROJECTS-02 slice 2 — the Project Quote rail (Amazon-style cart): a
 *  simple Subtotal + "Go to Ballpark" CTA pinned at the top, then the list of
 *  items added to this project (name + price + qty + remove). The full pricing
 *  cascade (costs / fees / provisions / VAT) lives on the Ballpark Cost tab —
 *  the CTA takes you there. */
@Component({
  selector: 'app-project-quote-rail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CurrencyPipe, LucideAngularModule, QtyInputComponent],
  host: { class: 'bp-card block p-4' },
  template: `
    <div class="flex items-center justify-between gap-2">
      <h3 class="bp-card-title text-md">Project Costs</h3>
      <div class="flex items-center gap-2">
        <span class="bp-meta">{{ visibleLines().length }} item{{ visibleLines().length === 1 ? '' : 's' }}</span>
        <button type="button" class="-mr-1 shrink-0 rounded-md p-1 text-muted hover:bg-fill hover:text-text"
          aria-label="Close project costs" (click)="close.emit()">
          <lucide-icon name="x" [size]="16" />
        </button>
      </div>
    </div>

    @if (visibleLines().length === 0) {
      <p class="bp-caption mt-3">No items yet — add from the marketplace with the + on a card.</p>
    } @else {
      <!-- Subtotal + primary CTA pinned at the top (Amazon-style). The
           authoritative Project Total (ex-VAT) when the cascade has loaded;
           a base-price subtotal until then. Full breakdown is on Ballpark Cost. -->
      <div class="mt-3 border-b border-hairline pb-4">
        <div class="flex items-baseline justify-between">
          <span class="bp-field-label">Subtotal</span>
          <span class="text-md font-semibold text-text">{{ headlineTotal() | currency: 'GBP' : 'symbol' : '1.0-0' }}</span>
        </div>
        <button type="button" class="bp-btn-accent mt-3 w-full" (click)="checkout.emit()">
          Go to Ballpark
        </button>
      </div>

      <div class="mt-4 flex flex-col gap-3">
        @for (g of groups(); track g.id) {
          <div>
            <div class="bp-cart-cat-band">{{ g.name }}</div>
            @for (sg of g.supplierGroups; track sg.supplierId) {
              <!-- Supplier band (matches the Ballpark quote) — a thin "<Supplier> · <City>" row. -->
              <div class="mt-1.5 flex items-center gap-1 bp-meta font-medium text-text">
                <lucide-icon name="store" [size]="12" class="shrink-0 text-muted" />
                <span class="truncate">{{ sg.supplierName || 'Unassigned' }}</span>
                @if (sg.supplierCity) { <span class="shrink-0 text-secondary">· {{ sg.supplierCity }}</span> }
              </div>
              <ul class="flex flex-col">
                @for (l of sg.items; track l.id) {
                <!-- Name gets the full column width on its own row (no thumb —
                     the cart is narrow); price + qty stepper sit below. -->
                <li class="flex flex-col gap-1.5 border-b border-hairline py-2.5 last:border-b-0">
                  <div class="flex items-start justify-between gap-2">
                    <span class="line-clamp-2 text-lg font-semibold leading-snug text-text">{{ l.name }}</span>
                    <button type="button" class="-mr-1 shrink-0 rounded-md p-1 text-muted hover:bg-fill hover:text-text" [attr.aria-label]="'Remove ' + l.name" (click)="removed.emit(l.id)">
                      <lucide-icon name="x" [size]="15" />
                    </button>
                  </div>
                  @if (l.variant?.label) {
                    <span class="bp-meta text-secondary">{{ l.variant!.label }}</span>
                  }
                  @if (addonCountFor(l.id); as n) {
                    <!-- pV2-ADDONS-02 — the add-ons fold into the bundle total; this hint says so. -->
                    <span class="bp-meta text-secondary"><lucide-icon name="plus" [size]="11" class="mr-0.5 inline align-[-1px]" />includes {{ n }} add-on{{ n === 1 ? '' : 's' }}</span>
                  }
                  <!-- A package has no per-unit price or qty of its own — those live on its
                       add-on lines; only the rolled-up total shows (pV2-ADDONS-02). -->
                  @if (!isPackage(l)) {
                    <div class="flex items-center justify-between gap-2">
                      <span class="bp-body-small text-secondary">{{ priced(l) ? (railUnit(l) | currency: 'GBP' : 'symbol' : '1.0-2') : 'POA' }}{{ l.unit ? ' / ' + l.unit : '' }}</span>
                      <app-qty-input
                        class="shrink-0"
                        [value]="l.quantity"
                        [label]="l.name"
                        (click)="$event.stopPropagation()"
                        (qtyCommit)="qtyChanged.emit({ lineId: l.id, quantity: $event })"
                      />
                    </div>
                  }
                  @if (priced(l) || isPackage(l)) {
                    <div class="flex justify-end">
                      <span class="bp-body-small font-semibold tabular-nums text-text">{{ railBundle(l) | currency: 'GBP' : 'symbol' : '1.0-0' }}</span>
                    </div>
                  }
                </li>
                }
              </ul>
            }
          </div>
        }
      </div>
    }
  `,
})
export class ProjectQuoteRailComponent {
  readonly lines = input.required<QuoteLine[]>();
  /** The server estimate cascade — null until loaded. When present the headline
   *  Subtotal shows Project Costs (the cart's categorised items, marked up);
   *  else a base subtotal. Fees/provisions are excluded — they're not in the cart. */
  readonly breakdown = input<EstimateBreakdown | null>(null);
  /** pV2-PRICING-SSOT-01 Part E — both carry the project_items ROW id
   *  (`l.id`), the one key every per-line mutation uses. */
  readonly removed = output<string>();
  readonly qtyChanged = output<{ lineId: string; quantity: number }>();
  readonly checkout = output<void>();
  /** Close the cart panel (X in the header). */
  readonly close = output<void>();

  /** Lines shown in the Project Quote. Declined/cancelled lines drop off (out of
   *  scope), and so do the agent's Fees — lines with no catalogue category
   *  (categoryId = null): those are entered/managed on Ballpark Cost, not the
   *  cart. */
  protected readonly visibleLines = computed(() =>
    this.lines().filter((l) => !isDeclined(l) && l.categoryId != null),
  );

  /** Cart lines grouped by category, then by SUPPLIER within each — the SAME grouping as the
   *  Ballpark quote (shared helpers; Liam 2026-11-28, the rail was missing the supplier band).
   *  Only TOP-LEVEL lines are grouped; add-on children nest under their parent (pV2-ADDONS-02). */
  protected readonly groups = computed(() =>
    groupByCategory(topLines(this.visibleLines())).map((g) => ({ ...g, supplierGroups: bySupplier(g.items) })),
  );

  /** pV2-ADDONS-02 — parent line id → its add-on children. They don't get their own cart
   *  rows (Liam 2026-11-28); their cost folds into the parent's bundle total + a count hint. */
  private readonly addonsMap = computed(() => addonsByParent(this.visibleLines()));
  protected addonsFor(parentId: string): QuoteLine[] { return this.addonsMap().get(parentId) ?? []; }
  protected addonCountFor(parentId: string): number { return this.addonsFor(parentId).length; }
  /** A "package" line — a priceless container whose cost is all on its add-ons (pV2-ADDONS-02).
   *  Its own per-unit price + qty are hidden; the bundle total still shows. */
  protected isPackage(l: QuoteLine): boolean { return unitPrice(l) === 0 && this.addonCountFor(l.id) > 0; }

  /** Indicative subtotal, used until the cascade loads — via lineCost() so it
   *  honours install + volume tiers, not a raw base × qty (BE-00105). */
  private readonly subtotal = computed(() =>
    this.visibleLines().reduce((sum, l) => sum + lineCost(l), 0)
  );

  /** The headline Subtotal (ex-VAT): Project Costs from the server cascade once
   *  loaded (matches Ballpark Cost's Project Costs — the cart's categorised
   *  items, marked up, excluding fees/provisions), else the indicative base
   *  subtotal. */
  protected readonly headlineTotal = computed(() => this.breakdown()?.projectCosts ?? this.subtotal());

  /** Client-facing markup (1 + margin%) — the cart shows the marked-up figures
   *  the client sees, so the per-item totals sum to the marked-up headline
   *  Subtotal (Project Costs). 1 until the cascade loads. */
  protected readonly markup = computed(() => 1 + (this.breakdown()?.marginPct || 0) / 100);

  /** Marked-up, tier-aware per-unit price for a cart line (reconciles with
   *  railTotal: unit × qty ≈ total). */
  protected railUnit(l: QuoteLine): number { return unitPrice(l) * this.markup(); }
  /** Marked-up line total for a cart line (pV2-PRICING-SSOT-01 lineCost). */
  protected railTotal(l: QuoteLine): number { return lineCost(l) * this.markup(); }
  /** The marked-up BUNDLE total shown on the parent row — the line plus its add-ons
   *  (pV2-ADDONS-02); the add-ons have no rows of their own. */
  protected railBundle(l: QuoteLine): number {
    const extras = this.addonsFor(l.id).reduce((s, a) => s + (isDeclined(a) ? 0 : lineCost(a)), 0);
    return (lineCost(l) + extras) * this.markup();
  }
  /** Has a resolvable price? Gate POA on the RESOLVED unit (which honours variant upcharge +
   *  volume tiers), NOT raw base_price — a variant line prices via the upcharge with a null base. */
  protected priced(l: QuoteLine): boolean { return unitPrice(l) > 0; }
}
