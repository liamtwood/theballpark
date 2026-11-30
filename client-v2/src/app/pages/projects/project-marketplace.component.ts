import { ChangeDetectionStrategy, Component, computed, inject, input, resource, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { MessageService } from 'primeng/api';
import { LucideAngularModule } from 'lucide-angular';
import { MarketplaceStore } from '../marketplace/marketplace-store';
import { CatalogueService } from '../../core/marketplace/catalogue.service';
import { CatalogueSupplier, CatalogueItem } from '../../shared/catalogue/catalogue.types';
import { QuickViewDialogComponent, QuickAddEvent } from '../marketplace/quick-view-dialog.component';
import { AddToActiveProjectDialogComponent } from '../marketplace/add-to-active-project-dialog.component';
import { AddToProjectItem } from '../marketplace/add-to-project-dialog.component';
import { CatalogueGridComponent } from '../../shared/catalogue/catalogue-grid.component';
import { CategoryStripComponent } from '../../shared/catalogue/category-strip.component';
import { SupplierGridComponent } from '../../shared/catalogue/supplier-grid.component';
import { MarketplaceWorkspaceComponent } from '../marketplace/marketplace-workspace.component';
import { FavouritesStore } from '../../core/marketplace/favourites.store';
import { ProjectService } from '../../core/projects/project.service';
import { EstimateBreakdown, QuoteLine } from '../../core/projects/project.types';
import { errorDetail } from '../../core/http-error';
import { ProjectQuoteRailComponent } from './project-quote-rail.component';
import { isDeclined } from './quote-line.util';

/** pV2-PROJECTS-02 slice 2 — the inside-project Marketplace tab. The SAME
 *  catalogue engine the global marketplace + supplier store mount (RP-06,
 *  third consumer: provides its own MarketplaceStore, reuses filter-band /
 *  category-strip / catalogue-grid / item-card). The right column is the
 *  persistent Project Quote rail (a cart always shows — so NOT the
 *  hide-in-card-view preview rail). The card + adds/removes THIS project's
 *  quote; the heart stays wishlist. */
@Component({
  selector: 'app-project-marketplace',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MarketplaceWorkspaceComponent,
    CategoryStripComponent,
    CatalogueGridComponent,
    SupplierGridComponent,
    QuickViewDialogComponent,
    AddToActiveProjectDialogComponent,
    ProjectQuoteRailComponent,
    LucideAngularModule,
  ],
  providers: [MarketplaceStore],
  /* Viewport-fit, independent column scroll — same structure as the global
     marketplace (catalogue-layout): filter band anchored, three columns
     each scroll within themselves. The quote rail is ALWAYS visible (a
     cart, not the hide-in-card preview), so this is a bespoke 3-col grid
     rather than catalogue-layout's slot. */
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <!-- Shared marketplace chrome (container + search/cluster + gray drill-down
         rail + grid). Project-specific bits are the strip data, the card "+"
         (adds to THIS project's quote) and the quote cart rail on the right —
         toggled by the cart icon in the controls. -->
    <app-marketplace-workspace [framed]="false" [showCart]="true" [cartCount]="visibleQuoteCount()" [(cartOpen)]="cartOpen">
      <app-category-strip
        strip
        mode="drilldown"
        [categories]="stripCategories()"
        [activeId]="store.categoryId()"
        [totalCount]="store.mode() === 'suppliers' ? scopedTotal() : allItemsCount()"
        [subcategories]="store.mode() === 'items' ? stripSubcategories() : []"
        [activeSubId]="store.subcategoryId()"
        [subSubcategories]="store.mode() === 'items' ? stripSubSubcategories() : []"
        [activeSubSubId]="store.subSubcategoryId()"
        (categorySelected)="store.setCategory($event)"
        (subcategorySelected)="store.setSubcategory($event)"
        (subSubcategorySelected)="store.setSubSubcategory($event)"
      />

      @if (store.parentId()) {
        <!-- pV2-STORE-VARIANT-CHILDREN-01 — variant drill breadcrumb + exit. Shared with the
             global marketplace; was missing here, so a drill had no way back (Liam 2026-11-28). -->
        <button type="button" class="bp-drill-back" (click)="store.exitPackageDrill()">
          <lucide-icon name="chevron-left" [size]="16" />
          <span class="bp-drill-back__label">Back</span>
          <span class="bp-drill-back__crumb"><lucide-icon name="package-open" [size]="14" /> {{ store.packageLabel() || 'Packages' }} for {{ store.packageName() || 'item' }}</span>
        </button>
      }

      @if (store.mode() === 'suppliers') {
        @if (relevantSuppliersRes.isLoading()) {
          <p class="bp-body-small text-secondary">Loading…</p>
        } @else if (relevantSuppliers().length === 0) {
          <p class="bp-body-small text-secondary">
            No suppliers serve {{ store.categoryId() ? 'this category' : 'any category' }} yet.
          </p>
        } @else {
          <app-supplier-grid
            [suppliers]="relevantSuppliers()"
            [viewMode]="store.viewMode()"
            [dense]="true"
            [favouriteIds]="favs.suppliers()"
            (favouriteToggled)="favs.toggle('supplier', $event)"
            (supplierSelected)="store.viewSupplierItems($event)"
          />
        }
      } @else if (store.loadingFirstPage()) {
        <p class="bp-body-small text-secondary">Loading…</p>
      } @else if (store.items().length === 0) {
        <p class="bp-body-small text-secondary">No items match — try a different search or category.</p>
      } @else {
        <app-catalogue-grid
          [items]="store.items()"
          [viewMode]="store.viewMode()"
          [selectedId]="store.itemId()"
          [favouriteIds]="favs.items()"
          [quoteDraftIds]="quoteIds()"
          [showQuickView]="true"
          [dense]="true"
          (entitySelected)="openQuickView($event)"
          (quickView)="openQuickView($event)"
          (favouriteToggled)="favs.toggle('item', $event)"
          (quoteToggled)="onQuoteToggle($event)"
          (changed)="store.reloadItems()"
        />
        @if (store.hasMore()) {
          <div class="mt-6 flex justify-center">
            <button type="button" class="bp-btn-outline" [disabled]="store.loadingMore()" (click)="store.showMore()">
              {{ store.loadingMore() ? 'Loading…' : 'Show more' }}
            </button>
          </div>
        }
      }

      <!-- The project quote cart (the card we hid) — projected into the
           workspace's right-side slot; shows only when the cart is toggled. -->
      <app-project-quote-rail
        cart
        [lines]="quoteLines()"
        [breakdown]="est.value() ?? null"
        (removed)="onRemoveLine($event)"
        (qtyChanged)="onQtyChange($event.lineId, $event.quantity)"
        (checkout)="onCheckout()"
        (close)="cartOpen.set(false)"
      />
    </app-marketplace-workspace>

    <!-- Quick View — inside a project, "Add to ballpark" adds straight to
         THIS project's quote (no picker). -->
    <app-quick-view-dialog
      [item]="quickItem()"
      (close)="quickItem.set(null)"
      (add)="onQuickAdd($event)"
    />
    <!-- Live project → pick a supplier + settlement for the new item. -->
    <app-add-to-active-project-dialog
      [item]="activeAdd()?.item ?? null"
      [projectId]="activeAdd()?.projectId ?? null"
      (close)="activeAdd.set(null)"
      (added)="onActiveAdded($event)"
    />
  `,
})
export class ProjectMarketplaceComponent {
  protected readonly store = inject(MarketplaceStore);
  protected readonly favs = inject(FavouritesStore);
  private readonly projects = inject(ProjectService);
  private readonly catalogue = inject(CatalogueService);
  private readonly toast = inject(MessageService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly projectId = input.required<string>();
  /** The project's status — 'active' routes the card + through the supplier +
   *  settlement flow instead of a silent add (Liam 2026-11-02). */
  readonly projectStatus = input<string | null>(null);

  /** The live-project add-in-flight (item + project) → opens the active-add dialog. */
  protected readonly activeAdd = signal<{ projectId: string; item: AddToProjectItem } | null>(null);

  /** Whether the project-costs cart rail is open (two-way with the workspace). */
  protected readonly cartOpen = signal(false);

  /** The item whose Quick View dialog is open (null = closed). */
  protected readonly quickItem = signal<CatalogueItem | null>(null);

  protected openQuickView(itemId: string): void {
    this.quickItem.set(this.store.items().find((i) => i.id === itemId) ?? null);
  }

  /** Quick View "Add to ballpark" → add to THIS project's quote (no picker).
   *  No-op with a note if it's already in the quote (toggle would remove it). */
  protected onQuickAdd(e: QuickAddEvent): void {
    this.quickItem.set(null);
    if (this.quoteIds().has(e.id)) {
      this.toast.add({ severity: 'info', summary: 'Already in the ballpark.', life: 3000 });
      return;
    }
    void this.onQuoteToggle(e.id, e.variant, e.quantity, e.extras, e.installed);
  }

  /** The active-add dialog finished — the line + supplier brief were created
   *  server-side; refresh the quote + estimate. */
  protected onActiveAdded(e: { projectId: string; itemName: string }): void {
    this.activeAdd.set(null);
    this.loader.reload();
    this.est.reload();
    this.toast.add({ severity: 'success', summary: `Added ${e.itemName} as a ballpark.`, life: 3000 });
  }

  /** "All Categories" count = sum of the rail counts (no extra request). */
  protected readonly allItemsCount = computed(() =>
    this.store.categories().reduce((sum, c) => sum + c.count, 0)
  );

  /** The category set in the strip. Items mode = the full catalogue;
   *  Suppliers mode = only the categories present in this project's quote,
   *  so the agent fans out to project-relevant suppliers only. */
  protected readonly stripCategories = computed(() =>
    // Both modes show the full catalogue (categories with items). The Suppliers tab
    // must let you browse ANY category — pick one → that category's suppliers; "All
    // Categories" → every supplier with an active item (Liam 2026-09-26; was scoped
    // to the project's quote categories, which hid off-project stores).
    this.store.categories().filter((c) => c.count > 0)
  );

  /** Subcategories with at least one item — empties hidden from the rail. */
  protected readonly stripSubcategories = computed(() =>
    this.store.subcategories().filter((s) => s.count > 0),
  );
  /** The 3rd rail level — the selected subcategory's non-empty children. */
  protected readonly stripSubSubcategories = computed(() =>
    this.store.subSubcategories().filter((s) => s.count > 0),
  );

  /** "All Categories" count in Suppliers mode = the full catalogue's item count
   *  (matches the widened strip). */
  protected readonly scopedTotal = computed(() =>
    this.stripCategories().reduce((sum, c) => sum + c.count, 0)
  );

  /** Suppliers shown in the Suppliers tab. A specific category → that category's
   *  suppliers; "All Categories" (no cat) → EVERY supplier with an active approved
   *  item in any category (Liam 2026-09-26; was scoped to the project's quote
   *  categories, which hid off-project stores). Server sorts by name. */
  protected readonly relevantSuppliersRes = resource({
    params: () => (this.store.mode() === 'suppliers' ? { cat: this.store.categoryId() } : undefined),
    loader: async ({ params }) => (await this.catalogue.suppliers({ cat: params.cat })).items,
  });
  protected readonly relevantSuppliers = computed(() => this.relevantSuppliersRes.value() ?? []);

  protected readonly quoteLines = signal<QuoteLine[]>([]);
  protected readonly quoteIds = computed(() => new Set(this.quoteLines().map((l) => l.itemId)));

  /** Cart-badge count — matches the rail (declined + fee lines drop off; fees
   *  are the null-category lines, managed on Ballpark Cost, not the cart). */
  protected readonly visibleQuoteCount = computed(
    () => this.quoteLines().filter((l) => !isDeclined(l) && l.categoryId != null).length,
  );

  private readonly loader = resource<QuoteLine[], string>({
    params: () => this.projectId(),
    loader: async ({ params }) => {
      const lines = await firstValueFrom(this.projects.quoteItems(params));
      this.quoteLines.set(lines);
      return lines;
    },
  });

  /** The SAME server cascade the Final Quote uses (scope 'all') — so the
   *  Project Quote total is always identical: install, contingency, margin and
   *  VAT, declined lines excluded. Reloaded after every add / remove / qty. */
  protected readonly est = resource<EstimateBreakdown, string>({
    params: () => this.projectId(),
    loader: ({ params }) => firstValueFrom(this.projects.estimate(params, 'all')),
  });

  /** + on a marketplace CARD — ADD the catalogue item to this project's quote
   *  (optimistic, revert on failure). Add-only: a second click on an already-
   *  added card is a no-op with a toast (matches Quick View's onQuickAdd) —
   *  removal is via the cart / Ballpark Cost list ✕, not the card + (Liam QC
   *  2026-10-14; the + used to toggle the line back OUT). The card works in
   *  catalogue-item space (quoteIds is a Set of item_ids). */
  protected async onQuoteToggle(itemId: string, variant: QuickAddEvent['variant'] = null, quantity?: number, extras?: QuickAddEvent['extras'], installed?: boolean): Promise<void> {
    const id = this.projectId();
    if (this.quoteIds().has(itemId)) {
      this.toast.add({ severity: 'info', summary: 'Already in the ballpark.', life: 3000 });
      return;
    }
    // Live project → the supplier + settlement dialog, not a silent add (Liam 2026-11-02).
    if (this.projectStatus() === 'active') {
      const it = this.store.items().find((i) => i.id === itemId);
      if (it) {
        this.activeAdd.set({ projectId: id, item: { id: it.id, name: it.name, basePrice: it.basePrice, unit: it.unit } });
        return;
      }
    }
    const before = this.quoteLines();
    try {
      const line = await firstValueFrom(this.projects.addQuoteItem(id, itemId, variant, quantity, extras, installed));
      this.quoteLines.update((ls) => [...ls, line]);
      // The response is the PARENT line only; any add-on lines were created server-side
      // in the same request, so reload the quote to pull them in (pV2-ADDONS-02).
      if (extras?.length) this.loader.reload();
      this.est.reload();
    } catch (err) {
      this.quoteLines.set(before);
      this.toast.add({ severity: 'error', summary: "Couldn't update the quote — please try again.", detail: errorDetail(err), life: 4000 });
    }
  }

  /** The cart rail's remove (X) — deletes a specific line by its project_items
   *  ROW id (pV2-PRICING-SSOT-01 Part E; unambiguous even if the same item
   *  appears twice). Optimistic, revert + toast on failure. */
  protected async onRemoveLine(lineId: string): Promise<void> {
    const id = this.projectId();
    const before = this.quoteLines();
    this.quoteLines.update((ls) => ls.filter((l) => l.id !== lineId));
    try {
      await firstValueFrom(this.projects.removeQuoteItem(id, lineId));
      this.est.reload();
    } catch (err) {
      this.quoteLines.set(before);
      this.toast.add({ severity: 'error', summary: "Couldn't remove the item — please try again.", detail: errorDetail(err), life: 4000 });
    }
  }

  /** Inline quantity edit on a quote line — optimistic, revert + toast on
   *  failure (pV2-QUANTITY-01). `lineId` is the project_items ROW id
   *  (pV2-PRICING-SSOT-01 Part E / BE-00106 — the rail used to emit the
   *  catalogue item_id here, which the endpoint rejected). */
  protected async onQtyChange(lineId: string, quantity: number): Promise<void> {
    const id = this.projectId();
    const before = this.quoteLines();
    this.quoteLines.update((ls) => ls.map((l) => (l.id === lineId ? { ...l, quantity } : l)));
    try {
      await firstValueFrom(this.projects.setQuoteItemQuantity(id, lineId, quantity));
      this.est.reload();
    } catch (err) {
      this.quoteLines.set(before);
      this.toast.add({ severity: 'error', summary: "Couldn't update the quantity — please try again.", detail: errorDetail(err), life: 4000 });
    }
  }

  /** Rail's "See Final Project Quote" → the Final Quote tab (matches the CTA
   *  label; the Message Suppliers action lives there). */
  protected onCheckout(): void {
    this.router
      .navigate([], { relativeTo: this.route, queryParams: { tab: 'final' }, queryParamsHandling: 'merge' })
      .catch((err) => console.warn('[ProjectMarketplace] nav failed', err));
  }
}
