import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, model, output, resource, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { CurrencyPipe } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { DrawerComponent } from '../../shared/drawer/drawer.component';
import { CatalogueService } from '../../core/marketplace/catalogue.service';
import { StoreItemService, VariantRow } from '../../core/store/store-item.service';
import { CatalogueItem, CategoryInfo } from '../../shared/catalogue/catalogue.types';
import { GalleryImage } from '../../core/media/media.types';

/** The seed a picked catalogue item (+ optional variant) hands back to the host, shaped to
 *  fold straight into an Add-Ons ChildRow (pV2-ADDONS-BUNDLE-REF-01). */
export interface BundlePartPick {
  sourceItemId: string;
  variantId?: string;
  name: string;
  cost: string;
  unit: string;
  timeUnit: string;
  serves: string;
  color: string;
  images: GalleryImage[];
  qty: string;
}

/** pV2-ADDONS-BUNDLE-REF-01 — "Add part from catalogue": curate a bundle part by REFERENCING
 *  one of the supplier's own items (and a specific variant if it has them), rather than
 *  hand-typing it. Pick → choose variant → qty → Add; the host drops it into the Add-Ons grid
 *  as a part linked back to its source (name/cost snapshot + source_item_id/variant_id). Stays
 *  open after an Add so a kit (armchair + loveseat + sofa) is built in one sitting. */
@Component({
  selector: 'app-bundle-part-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, CurrencyPipe, LucideAngularModule, DrawerComponent],
  template: `
    <app-drawer [(open)]="open" title="Add part from catalogue" width="560px" [hasFooter]="true" (closed)="reset()">
      <!-- STEP 1 — pick an item from your catalogue -->
      @if (!selected()) {
        <!-- Category filter — defaults to the parent item's category so the list opens scoped to
             what you're building; "All categories" widens it (Liam 2026-12-10). -->
        @if (categories().length) {
          <select class="bp-input-field mb-2 w-full" [ngModel]="category()" (ngModelChange)="category.set($event)" aria-label="Filter by category">
            <option value="">All categories</option>
            @for (c of categories(); track c.id) { <option [value]="c.id">{{ c.name }}</option> }
          </select>
        }
        <div class="flex h-9 items-center gap-2 rounded-[var(--radius-field)] border border-hairline bg-surface px-3">
          <lucide-icon name="search" [size]="15" class="text-muted" />
          <input type="search" class="w-full border-none bg-transparent p-0 text-md outline-none placeholder:text-muted focus:ring-0"
                 placeholder="Search your items…" [ngModel]="search()" (ngModelChange)="search.set($event)" />
        </div>

        @if (itemsRes.isLoading()) {
          <p class="bp-body-small text-muted mt-4">Loading…</p>
        } @else if (!items().length) {
          <p class="bp-body-small text-muted mt-4">No items found.</p>
        } @else {
          <div class="mt-3 flex flex-col gap-1">
            @for (it of items(); track it.id) {
              <button type="button" class="bp-part-row flex items-center gap-3 rounded-[var(--radius-field)] border border-hairline bg-surface px-3 py-2 text-left hover:border-accent"
                      (click)="choose(it)">
                @if (it.coverUrl) {
                  <img [src]="it.coverUrl" alt="" class="h-9 w-9 shrink-0 rounded-[var(--radius-sm)] object-cover" />
                } @else {
                  <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-fill text-muted"><lucide-icon name="image" [size]="16" /></span>
                }
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-md">{{ it.name }}</span>
                  <span class="block bp-body-small text-muted">{{ it.basePrice == null ? '—' : (it.basePrice | currency:'GBP':'symbol':'1.0-2') }}</span>
                </span>
                <lucide-icon name="chevron-right" [size]="16" class="text-muted" />
              </button>
            }
          </div>
        }
      }

      <!-- STEP 2 — chosen item: variant + qty -->
      @if (selected(); as it) {
        <button type="button" class="bp-body-small text-muted inline-flex items-center gap-1 hover:text-ink" (click)="back()">
          <lucide-icon name="chevron-left" [size]="14" /> All items
        </button>
        <div class="mt-2 flex items-center gap-3">
          @if (it.coverUrl) { <img [src]="it.coverUrl" alt="" class="h-12 w-12 rounded-[var(--radius-sm)] object-cover" /> }
          <div class="min-w-0">
            <div class="truncate text-lg font-medium">{{ it.name }}</div>
          </div>
        </div>

        @if (variantsRes.isLoading()) {
          <p class="bp-body-small text-muted mt-4">Loading variants…</p>
        } @else if (variants().length) {
          <!-- The item HAS variants → a bundle part must be a SPECIFIC one (never the abstract
               base-with-variants). Pick is required; Add stays disabled until chosen (Liam 2026-11-28). -->
          <label class="bp-field-label mt-4 block">Variant <span class="text-danger">*</span></label>
          <select class="bp-input-field mt-1 w-full" [ngModel]="variantId()" (ngModelChange)="variantId.set($event)">
            <option value="" disabled>Choose a variant…</option>
            @for (v of variants(); track v.id) {
              <option [value]="v.id">{{ v.name }}{{ v.base_price == null ? '' : ' — ' + (v.base_price | currency:'GBP':'symbol':'1.0-2') }}</option>
            }
          </select>
        }

        <div class="mt-4 flex items-start gap-4">
          <div>
            <label class="bp-field-label block">Quantity</label>
            <input type="number" min="1" class="bp-input-field mt-1 w-28" [ngModel]="qty()" (ngModelChange)="qty.set($event)" />
          </div>
          <!-- The resolved price for ONE of the picked item/variant — the cost this part records.
               Read-only (it mirrors the catalogue), updates with the chosen variant (Liam 2026-12-08). -->
          <div>
            <label class="bp-field-label block">Cost (each)</label>
            <div class="bp-input-field mt-1 flex h-9 w-28 items-center bg-fill text-md text-secondary">{{ pickedCost() == null ? '—' : (pickedCost()! | currency:'GBP':'symbol':'1.0-2') }}</div>
          </div>
        </div>
      }

      <div drawer-footer>
        @if (selected()) {
          <button type="button" class="bp-btn-outline" (click)="back()">Back</button>
          <button type="button" class="bp-btn-grad" [disabled]="!canAdd()" (click)="emit()">
            <lucide-icon name="plus" [size]="15" /> Add part
          </button>
        } @else {
          <button type="button" class="bp-btn-outline" (click)="open.set(false)">Done</button>
        }
      </div>
    </app-drawer>
  `,
})
export class BundlePartPickerComponent {
  private readonly catalogue = inject(CatalogueService);
  private readonly store = inject(StoreItemService);

  /** Two-way open state (host toggles it). */
  readonly open = model<boolean>(false);
  /** The bundle's org — the item list is scoped to it (your own kit). */
  readonly supplierId = input<string | null>(null);
  /** The bundle item's own id — excluded from the list (a bundle can't contain itself). */
  readonly excludeId = input<string | null>(null);
  /** The parent item's top-level category — the picker's category filter DEFAULTS here so the list
   *  opens scoped to what you're building (pV2-ADDONS-BUNDLE-REF-01, Liam 2026-12-10). Null ⇒ All. */
  readonly defaultCategoryId = input<string | null>(null);
  /** A part was chosen — the host folds it into the Add-Ons grid. */
  readonly picked = output<BundlePartPick>();

  protected readonly search = signal('');
  /** The category filter — follows `defaultCategoryId` (resets to it whenever the parent's category
   *  changes), but a manual pick sticks for the session. '' = All categories. */
  protected readonly category = linkedSignal<string | null, string>({
    source: () => this.defaultCategoryId(),
    computation: (def) => def ?? '',
  });
  protected readonly selected = signal<CatalogueItem | null>(null);
  protected readonly qty = signal<string>('1');

  /** Your catalogue, scoped to the bundle's org; re-runs on search. Only while the drawer is
   *  open and a supplier is known (no empty-param fetch). */
  protected readonly itemsRes = resource({
    params: () => {
      const supplier = this.supplierId();
      if (!this.open() || !supplier) return undefined;
      return { supplier, cat: this.category() || undefined, q: this.search().trim() || undefined, rev: this.catalogue.rev() };
    },
    loader: ({ params }) => this.catalogue.items({ supplier: params.supplier, cat: params.cat, q: params.q }),
  });
  /** Top-level categories for the filter dropdown — loaded while the drawer is open. */
  protected readonly categoriesRes = resource({
    params: () => (this.open() ? { rev: this.catalogue.rev() } : undefined),
    loader: () => this.catalogue.categories(),
  });
  protected readonly categories = computed<CategoryInfo[]>(() => this.categoriesRes.value() ?? []);
  protected readonly items = computed<CatalogueItem[]>(() => {
    const ex = this.excludeId();
    // Top-level items only (no variant/addon children) and never the bundle itself.
    return (this.itemsRes.value()?.items ?? []).filter((i) => i.id !== ex && !i.parentName);
  });

  /** The chosen item's variants (type='variant' children) for the variant select. */
  protected readonly variantsRes = resource({
    params: () => { const it = this.selected(); return it ? { id: it.id } : undefined; },
    loader: ({ params }) => firstValueFrom(this.store.getVariants(params.id)),
  });
  // [] while the resource loads, so switching items never flashes the previous item's variants
  // (and the auto-first-variant below never latches onto a stale list).
  protected readonly variants = computed<VariantRow[]>(() => this.variantsRes.isLoading() ? [] : (this.variantsRes.value() ?? []));
  /** Pre-select the FIRST variant when an item has them, so the cost shows and Add is ready without
   *  a manual pick; a manual choice sticks, and it re-resolves to the first on the next item
   *  (Liam 2026-12-08). Writable (ngModel/reset still set it). */
  protected readonly variantId = linkedSignal<VariantRow[], string>({
    source: () => this.variants(),
    computation: (variants, previous) =>
      previous && variants.some((v) => v.id === previous.value) ? previous.value : (variants[0]?.id ?? ''),
  });
  protected readonly pickedVariant = computed<VariantRow | null>(() => {
    const id = this.variantId();
    return id ? this.variants().find((v) => v.id === id) ?? null : null;
  });
  /** The item's own "from" price — base price, else the lowest volume tier (mirrors the card's
   *  fromPrice). Used when the picked option carries no price of its own. */
  protected readonly itemFromPrice = computed<number | null>(() => {
    const it = this.selected();
    if (!it) return null;
    if (it.basePrice != null) return it.basePrice;
    const attrs = it.attributes as Record<string, unknown> | null;
    const tiers = Array.isArray(attrs?.['price_tiers']) ? (attrs!['price_tiers'] as { min?: unknown; price?: unknown }[]) : [];
    if (tiers.length) {
      const entry = tiers.reduce((lo, t) => (Number(t.min ?? 1) < Number(lo.min ?? 1) ? t : lo));
      const p = Number(entry.price);
      if (Number.isFinite(p) && p > 0) return p;
    }
    return null;
  });
  /** The configured cost — the variant's OWN price when it carries one; otherwise the item's
   *  resolved price. Colour variants are free (price sits on the parent), so a picked colour
   *  copies the item's base/tier price instead of £0 (Liam 2026-12-07). */
  protected readonly pickedCost = computed<number | null>(() => {
    const v = this.pickedVariant();
    if (v && v.base_price != null && Number(v.base_price) > 0) return Number(v.base_price);
    return this.itemFromPrice();
  });
  /** Can "Add part" fire? A variantless item adds its base; an item WITH variants needs a
   *  specific one chosen first (no abstract base-with-variants part) — Liam 2026-11-28. */
  protected readonly canAdd = computed<boolean>(() => !!this.selected() && (this.variants().length === 0 || !!this.variantId()));

  protected choose(it: CatalogueItem): void { this.selected.set(it); this.variantId.set(''); this.qty.set('1'); }
  protected back(): void { this.selected.set(null); this.variantId.set(''); }
  protected reset(): void { this.selected.set(null); this.variantId.set(''); this.search.set(''); this.qty.set('1'); this.category.set(this.defaultCategoryId() ?? ''); }

  protected emit(): void {
    const it = this.selected();
    if (!it || !this.canAdd()) return;
    const v = this.pickedVariant();
    const cost = this.pickedCost();
    const cover: GalleryImage[] = it.coverUrl ? [{ url: it.coverUrl, focalX: 50, focalY: 50 }] : [];
    this.picked.emit({
      sourceItemId: it.id,
      variantId: v?.id,
      name: v ? `${it.name} — ${v.name}` : it.name,
      cost: cost == null ? '' : String(cost),
      unit: (v?.unit ?? it.unit) ?? '',
      timeUnit: (v?.time_unit ?? it.timeUnit) ?? '',
      serves: (v?.serves ?? it.serves) == null ? '' : String(v?.serves ?? it.serves),
      color: v?.attributes?.color ?? '',
      images: v && Array.isArray(v.images) && v.images.length ? v.images : cover,
      qty: this.qty().trim() || '1',
    });
    // Stay open; reset the selection so the next part can be picked (build a kit in one sitting).
    this.back();
  }
}
