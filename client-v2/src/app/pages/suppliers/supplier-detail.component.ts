import { ChangeDetectionStrategy, Component, computed, effect, inject, resource, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { LucideAngularModule } from 'lucide-angular';
import { ToastModule } from 'primeng/toast';
import { MessageService } from 'primeng/api';
import { AuthService } from '../../core/auth/auth.service';
import { CatalogueService } from '../../core/marketplace/catalogue.service';
import { FavouritesStore } from '../../core/marketplace/favourites.store';
import { MarketplaceStore } from '../marketplace/marketplace-store';
import { MarketplaceWorkspaceComponent } from '../marketplace/marketplace-workspace.component';
import { QuickViewDialogComponent, DraftOptions } from '../marketplace/quick-view-dialog.component';
import { QuickEditDialogComponent } from '../marketplace/quick-edit-dialog.component';
import { forkJoin, Observable } from 'rxjs';
import { CatalogueItem } from '../../shared/catalogue/catalogue.types';
import { StoreItemService, StoreItemWrite } from '../../core/store/store-item.service';
import { CatalogueGridComponent } from '../../shared/catalogue/catalogue-grid.component';
import { CategoryStripComponent } from '../../shared/catalogue/category-strip.component';
import { CategoryInfo, SupplierDetail, SupplierSubcategory } from '../../shared/catalogue/catalogue.types';
import { StorefrontPanelComponent } from './storefront-panel.component';
import { OrgProfileEditComponent } from '../settings/profile/org-profile-edit.component';
import { WebsiteImportPanelComponent } from './website-import-panel.component';
import { PageHeroComponent } from '../../shell/page-hero/page-hero.component';
import { TabBandTab } from '../../shared/tab-band/tab-band.component';
import { HScrollComponent } from '../../shared/hscroll/hscroll.component';
import { ItemSelectionStore } from '../../shared/catalogue/item-selection.store';
import { BulkActionBarComponent } from '../../shared/catalogue/bulk-action-bar.component';

/** The merchandising tag the shopfront's "What's Hot" menu features. */
const WHATS_HOT = "What's Hot";

/** pV2-06d — /suppliers/:id (the v1.65dm supplier detail, decomposed):
 *  hero (name + city + favourite heart + tab band) over two tabs —
 *  STOREFRONT (brand panel, category chips with counts, contact card) and
 *  STORE: the SAME engine + store + rail the marketplace mounts
 *  (v2.15b chat-audit fix — MarketplaceStore is PROVIDED here with its
 *  pinned-supplier scope from :id; the mini-store duplication is gone).
 *  Tab + drill live in the URL (?tab=store&cat=&item=). */
@Component({
  selector: 'app-supplier-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    LucideAngularModule,
    PageHeroComponent,
    HScrollComponent,
    CatalogueGridComponent,
    CategoryStripComponent,
    MarketplaceWorkspaceComponent,
    QuickViewDialogComponent,
    QuickEditDialogComponent,
    StorefrontPanelComponent,
    OrgProfileEditComponent,
    WebsiteImportPanelComponent,
    ToastModule,
    BulkActionBarComponent,
  ],
  providers: [MarketplaceStore, ItemSelectionStore, MessageService],
  /* Both tabs are viewport-fit: the hero + Storefront/Store toggle stay
     anchored and only the content from the banner down scrolls (Liam QC
     2026-06-22). Store scrolls per-column inside catalogue-layout; Storefront
     scrolls its own single column (overflow-y on .bp-page-body below). md+
     only — mobile keeps the natural page scroll (the .bp-vpfit media query). */
  host: { class: 'block bp-vpfit', '(document:click)': 'onDocumentClick($event)' },
  template: `
    @if (detail.value(); as sup) {
      <!-- Brand header (pV2-STOREFRONT-MENU-01 / Liam 2026-09-25): on the Shopfront
           tab the supplier's cover image sits BEHIND the hero (name + city) and the
           tab band, so the header IS the brand banner. Other tabs render it plain. -->
      <!-- Cover image removed from the hero on Shopfront + My Shop (Liam 2026-11-02). -->
      <div class="bp-supplier-brandhead">
        <app-page-hero align="block" [eyebrow]="heroEyebrow()" [back]="heroBack()" [title]="sup.name" [subtitle]="sup.city ?? ''">
          <div hero-actions class="flex items-center gap-3">
            @if (isOwner() && tab() === 'store') {
              <!-- pV2-STORE-01 / pV2-STORE-QUICKEDIT-01 — owner's sole "add product" here (the
                   separate full-editor link was dropped, Liam 2026-12-17). Only on the My Shop
                   (store) tab, not Profile / Shopfront. Quick-add mints a draft and opens it
                   straight in the Quick Edit dialog. Gated on a selected rail category: with no
                   category the standard-primary button self-explains ("Select a category first",
                   disabled); once one is picked it collapses to the icon-only +. No hover needed. -->
              <button type="button" class="bp-btn--primary" aria-label="Add product"
                      [disabled]="quickAddBusy() || !quickAddCategory()"
                      (click)="openQuickAdd()">
                <lucide-icon name="plus" [size]="15" />
                <span>{{ quickAddCategory() ? 'Add product' : 'Select a category first' }}</span>
              </button>
            } @else if (isAgent()) {
              <button
                type="button"
                class="bp-fav-btn !static"
                [class.bp-fav-btn--on]="favs.suppliers().has(sup.id)"
                [attr.aria-label]="'Favourite ' + sup.name"
                (click)="favs.toggle('supplier', sup.id)"
              >
                <lucide-icon name="heart" [size]="15" />
              </button>
            }
          </div>
        </app-page-hero>

        <!-- Tab band — the unified org-management surface. Shown for anyone with
             more than one tab: the OWNER (acting as this org via the switcher) gets
             Profile · Shopfront · My Shop and manages it in place; the platform admin
             adds AI Assist; agents/public get Shopfront · Shop. -->
        @if (tabs().length > 1) {
          <!-- Project-nav pill style, matching Projects + the in-project tabs (Liam 2026-11-02). -->
          <div class="flex justify-center px-6 pt-4 pb-1">
            <div class="bp-projnav" role="tablist" aria-label="Shop view">
              @for (t of tabs(); track t.key) {
                <button type="button" role="tab" class="bp-projnav-opt"
                        [class.bp-projnav-opt--active]="tab() === t.key"
                        [attr.aria-selected]="tab() === t.key"
                        (click)="setTab(t.key)">
                  @if (tab() === t.key) { <lucide-icon name="check" [size]="15" /> }
                  <span>{{ t.label }}</span>
                </button>
              }
            </div>
          </div>
        }
      </div>

      <!-- Category menu band (Shopfront) — full-bleed, flush under the brand image;
           centred UPPERCASE links, no chevron. The mega-menu drops each subcategory's
           children; a click browses this supplier's items in place. Lights up the
           moment their items are loaded (pV2-STOREFRONT-MENU-01). -->
      @if (tab() === 'storefront' && shopNavCats(sup).length) {
        <div class="bp-shopfront-menu relative">
          @if (shopSoleCat(sup); as sole) {
            <!-- Single-category shopfront (Liam): promote the ONE category's subcategories
                 to the menu — each browses in place; no mega-menu needed. -->
            <div class="mx-auto w-full max-w-[var(--workspace-max)] px-2 py-2">
              <app-hscroll>
                @if (hasHot(sup)) {
                  <button type="button" class="bp-shopfront-menu__link bp-shopfront-menu__link--hot" [class.bp-shopfront-menu__link--on]="isHotSelected()" (click)="shopPickHot()">🔥 What's Hot</button>
                }
                <button type="button" class="bp-shopfront-menu__link" (click)="shopPick(null, null, 'All items')">All items</button>
                @for (s of shopSoleSubcats(sup); track s.id) {
                  <button type="button" class="bp-shopfront-menu__link" (click)="shopPick(sole.id, s.id, s.name, s.tagline)">{{ s.name }}</button>
                }
              </app-hscroll>
            </div>
          } @else {
            <div class="mx-auto w-full max-w-[var(--workspace-max)] px-2 py-2">
              <app-hscroll>
                @if (hasHot(sup)) {
                  <button type="button" class="bp-shopfront-menu__link bp-shopfront-menu__link--hot" [class.bp-shopfront-menu__link--on]="isHotSelected()" (click)="shopPickHot()">🔥 What's Hot</button>
                }
                <button type="button" class="bp-shopfront-menu__link" (click)="shopPick(null, null, 'All items')">All items</button>
                @for (c of shopNavCats(sup); track c.id) {
                  <button
                    type="button"
                    class="bp-shopfront-menu__link"
                    [class.bp-shopfront-menu__link--on]="openCat() === c.id"
                    (click)="toggleCat(c.id)"
                  >{{ c.name }}</button>
                }
              </app-hscroll>
            </div>

            <!-- Mega-menu drops full-width (Amazon-style), floating over the content below. -->
            @if (shopMenu(sup); as m) {
              <div class="absolute inset-x-0 top-full z-30 border-b border-hairline bg-surface shadow-[var(--shadow-md)]">
                <div class="mx-auto grid max-w-[var(--workspace-max)] grid-cols-2 gap-x-8 gap-y-6 px-6 py-6 sm:grid-cols-3">
                  @for (col of m.columns; track col.l2.id) {
                    <div class="flex flex-col gap-2">
                      <button type="button" class="text-left text-sm font-medium uppercase tracking-wide text-accent hover:underline" (click)="shopPick(m.categoryId, col.l2.id, col.l2.name, col.l2.tagline)">{{ col.l2.name }}</button>
                      @for (leaf of col.children; track leaf.id) {
                        <button type="button" class="text-left text-sm text-secondary hover:text-accent" (click)="shopPick(m.categoryId, leaf.id, leaf.name, leaf.tagline)">{{ leaf.name }}</button>
                      }
                    </div>
                  }
                </div>
              </div>
            }
          }
        </div>
      }

      <div class="bp-page-body" [class.overflow-y-auto]="tab() !== 'store'">
        @if (tab() === 'profile') {
          <!-- Profile — editable org editor (save-on-blur). Owner/admin only.
               Owner (acting AS this org) edits via their OWN-org endpoint
               (/api/organisation, orgId unset); a platform admin viewing ANOTHER
               org targets /api/admin/orgs/:id. Pass the RESOLVED org UUID (sup.id),
               never pinnedSupplierId() — the URL param is the human handle now
               (pV2-BPIN-01), and the admin route keys by UUID (a handle → uuid cast
               error → "Couldn't load this organisation"). -->
          <app-org-profile-edit [orgId]="isOwner() ? null : sup.id" />
        } @else if (tab() === 'storefront') {
          <!-- Shopfront — the read-only public brand page, for everyone. -->
          <app-storefront-panel
            [supplier]="sup"
            [subcategories]="subcats.value() ?? []"
            [selection]="shopBrowse()"
            [items]="store.items()"
            [itemsLoading]="store.itemsRes.isLoading()"
            [hasMore]="store.hasMore()"
            [favouriteIds]="favs.items()"
            [quoteDraftIds]="favs.quoteDraft()"
            (subcategorySelected)="browseSubcatCard($event)"
            (quickView)="openQuickView($event)"
            (favouriteToggled)="favs.toggle('item', $event)"
            (quoteToggled)="favs.toggleQuoteDraft($event)"
            (showMore)="store.showMore()"
            (gridChanged)="store.reloadItems()"
          />
        } @else if (tab() === 'ai') {
          <!-- AI Assist — admin-only catalogue extractor (Analyse → Prepare → Load).
               Items land pending → Approvals. Its own tab (was an inline block on the
               Shop tab) so the wizard + background-job progress have room to breathe. -->
          @if (canAiAssist() && sup.id; as orgId) {
            <div class="bp-gutter px-6">
              <div class="mx-auto w-full max-w-[var(--workspace-max)]">
                <!-- selfServe when acting-as (no cross_org_view) → own-org extract mount. -->
                <app-website-import-panel [orgId]="orgId" [selfServe]="!isPlatformAdmin()" (pulled)="onItemsChanged()" />
              </div>
            </div>
          }
        } @else {
          <!-- STORE — the SHARED marketplace workspace, pinned to this supplier.
               Same chrome as the global + in-project marketplace; the controls
               self-hide the Items|Suppliers type + supplier filter when pinned. -->
          <app-marketplace-workspace [supplierName]="detail.value()?.name ?? null">
            <app-category-strip
              strip
              mode="drilldown"
              [categories]="storeCategories(sup)"
              [activeId]="store.categoryId()"
              [totalCount]="supplierTotal(sup)"
              [subcategories]="storeSubcategories()"
              [activeSubId]="store.subcategoryId()"
              [subSubcategories]="storeSubSubcategories()"
              [activeSubSubId]="store.subSubcategoryId()"
              [moreLabel]="railMoreLabel()"
              (categorySelected)="store.setCategory($event)"
              (subcategorySelected)="store.setSubcategory($event)"
              (subSubcategorySelected)="store.setSubSubcategory($event)"
              (moreToggled)="toggleLevelExpanded()"
            />

            @if (store.parentId()) {
              <!-- pV2-STORE-VARIANT-CHILDREN-01 — packages drill breadcrumb + exit. -->
              <button type="button" class="bp-drill-back" (click)="store.exitPackageDrill()">
                <lucide-icon name="chevron-left" [size]="16" />
                <span class="bp-drill-back__label">Back</span>
                <span class="bp-drill-back__crumb"><lucide-icon name="package-open" [size]="14" /> {{ store.packageLabel() || 'Packages' }} for {{ store.packageName() || 'item' }}</span>
              </button>
            }
            @if (store.items().length === 0 && !store.itemsRes.isLoading()) {
              <p class="bp-body-small text-secondary">No items.</p>
            } @else {
              <app-catalogue-grid
                [items]="store.items()"
                [groupByTopCategory]="true"
                [viewMode]="store.viewMode()"
                [selectedId]="store.itemId()"
                [favouriteIds]="favs.items()"
                [quoteDraftIds]="favs.quoteDraft()"
                [showQuickView]="true"
                [dense]="true"
                [selectable]="store.showStatusFilters()"
                [selectedForBulk]="selection.ids()"
                (bulkToggle)="selection.toggle($event)"
                (bulkToggleAll)="$event ? selection.selectMany(store.items().map(i => i.id)) : selection.clear()"
                [inlineEdit]="tab() === 'store' && isOwner()"
                (reclassify)="bulkBar()?.openReclassifyFor($event)"
                (moreActions)="selectOnly($event)"
                (entitySelected)="openQuickView($event)"
                (quickView)="openQuickView($event)"
                (edit)="openQuickEdit($event)"
                (favouriteToggled)="favs.toggle('item', $event)"
                (quoteToggled)="favs.toggleQuoteDraft($event)"
                (changed)="store.reloadItems()"
              />
              @if (store.hasMore()) {
                <div class="mt-6 flex justify-center">
                  <button type="button" class="bp-btn-outline" [disabled]="store.loadingMore()" (click)="store.showMore()">
                    {{ store.loadingMore() ? 'Loading…' : 'Show more' }}
                  </button>
                </div>
              }
              <!-- SHARED sticky bulk-action bar (owner/admin management of this store). -->
              <app-bulk-action-bar (done)="store.reloadItems()" />
            }
          </app-marketplace-workspace>
        }
      </div>

      <!-- Item Quick View — a peek (no add-to-project here; buyers add via the
           card + / the global marketplace). -->
      <!-- The "Quick view" pill → a READ-ONLY peek (editable off). The footer "Edit" pencil
           still reaches the full editor page (canManage), so standard edit stays one click away
           (Liam 2026-12-11). Owner inline editing lives in the Quick Edit dialog below. -->
      <app-quick-view-dialog [item]="store.selectedItem()" [showAdd]="false"
        [canManage]="tab() === 'store' && (isOwner() || isPlatformAdmin())"
        (close)="store.selectItem(null)" />
      <!-- pV2-STORE-QUICKEDIT-01 — the My Shop card's Edit pencil opens this inline editor.
           Save keeps; Cancel discards (and a brand-new quick-add draft that's closed untouched is
           dropped, so an abandoned item never lingers as "Untitled item N", Liam 2026-12-15). -->
      <app-quick-edit-dialog [item]="editItem()"
        (patch)="onDraftPatch($event)"
        (draftOptions)="pendingDraftOptions.set($event)"
        (commit)="closeQuickEdit(false)"
        (cancel)="closeQuickEdit(true)"
        (close)="closeQuickEdit(true)" />
      <p-toast position="bottom-right" styleClass="bp-toast" />
    } @else if (detail.error()) {
      <div class="bp-page-body"><p class="bp-body-small text-warn">Supplier not found.</p></div>
    } @else {
      <div class="bp-page-body"><p class="bp-body-small text-secondary">Loading…</p></div>
    }
  `,
})
export class SupplierDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly catalogue = inject(CatalogueService);
  private readonly auth = inject(AuthService);
  protected readonly favs = inject(FavouritesStore);
  /** The SAME store class the marketplace provides — pinned via :id. */
  protected readonly store = inject(MarketplaceStore);
  /** "Add product" carries the rail's drilled-to category (deepest selected node) so a new item is
   *  pre-classified where the owner was browsing (pV2-STORE-ADD-FROM-RAIL-01, Liam 2026-12-10). */
  protected readonly newProductParams = computed<Record<string, string>>(() => {
    const cat = this.store.subSubcategoryId() || this.store.subcategoryId() || this.store.categoryId();
    const params: Record<string, string> = {};
    if (cat) params['category'] = cat;
    return params;
  });
  /** Quick add requires an explicit rail category (the deepest selected node) so the minted draft
   *  lands where the owner is browsing; without one the button self-explains ("Select a category
   *  first") rather than minting into an arbitrary category (Liam 2026-12-17). */
  protected readonly quickAddCategory = computed<string | null>(() => this.newProductParams()['category'] ?? null);
  /** My Shop rail (owner): each level shows the categories you STOCK by default, with a
   *  "Show more" toggle that reveals the full active taxonomy at THAT level so you can file an
   *  item under a category you don't yet use (pV2-STORE-CAT-DISPLAY-02, Liam 2026-12-17). The
   *  toggle lives on every level. Expansion is per node: 'ROOT' = the macro list, else the
   *  selected node id = its children. A level whose owned view is EMPTY force-expands (never a
   *  dead-end / blank rail) and shows no toggle — it's already the full set. */
  private readonly expandedKeys = signal<ReadonlySet<string>>(new Set());
  /** The node whose children the rail is currently listing: the selected sub (→ sub-subs), else
   *  the selected macro (→ subs), else ROOT (→ macros). */
  private readonly currentLevelKey = computed<string>(() => this.store.subcategoryId() ?? this.store.categoryId() ?? 'ROOT');
  protected toggleLevelExpanded(): void {
    const key = this.currentLevelKey();
    this.expandedKeys.update((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }
  /** The "Show more / Show fewer" label for the CURRENT level (null ⇒ no toggle). Owner only;
   *  hidden when there's nothing extra to reveal, and when the owned view is empty (already full). */
  protected readonly railMoreLabel = computed<string | null>(() => {
    if (!this.isOwner()) return null;
    const key = this.currentLevelKey();
    const full = this.fullRowsFor(key === 'ROOT' ? null : key);
    const owned = full.filter((r) => r.count > 0).length;
    if (owned === 0 || full.length <= owned) return null; // already full / nothing extra
    return this.expandedKeys().has(key) ? 'Show fewer' : 'Show more';
  });
  /** Shared bulk multi-select (pV2-ITEM-BULK-ACTIONS-01) — the My Shop/Shop grid. */
  protected readonly selection = inject(ItemSelectionStore);
  /** pV2-STORE-QUICKEDIT-01 — the store write client, for quick-add (create a draft). */
  private readonly storeItems = inject(StoreItemService);
  private readonly messages = inject(MessageService);
  /** The shared bulk bar (hosts the single-item reclassify picker too). */
  protected readonly bulkBar = viewChild(BulkActionBarComponent);
  /** Keep the selection ⊆ the loaded rows (filter change clears stale picks). */
  private readonly pruneSelection = effect(() => {
    this.selection.retainOnly(this.store.items().map((i) => i.id));
  });
  /** "…" on a card → select ONLY that item so the bulk action bar pulls up for it alone. */
  protected selectOnly(itemId: string): void {
    this.selection.clear();
    this.selection.toggle(itemId);
  }
  /** Canonical URL (EP-00021, pV2-BPIN-01) — the supplier page always settles on the
   *  handle. A caller that arrived by raw UUID (admin org links, old bookmarks) is
   *  rewritten to /suppliers/<handle> once the detail resolves, so everyone sees the
   *  same clean URL. The UUID still resolves (back-compat); this only swaps the bar.
   *  No loop: after the rewrite the param IS the handle, so the guard short-circuits. */
  private readonly _canonicalUrl = effect(() => {
    const param = this.store.pinnedSupplierId();
    const handle = this.detail.value()?.handle;
    if (param && handle && param !== handle && /^[0-9a-fA-F-]{36}$/.test(param)) {
      void this.router.navigate(['/suppliers', handle], {
        replaceUrl: true,
        queryParamsHandling: 'preserve',
      });
    }
  });

  // pV2-SUPPLIER-TABS-3-01 — three surfaces: Profile (editable, owner/admin only),
  // Shopfront (read-only public brand page, everyone), My Shop/Shop (items grid).
  // Items label is "My Shop" for the owner, "Shop" for admin/agents.
  protected readonly tabs = computed<TabBandTab[]>(() => {
    const items: TabBandTab = { key: 'store', label: this.isOwner() ? 'My Shop' : 'Shop' };
    // Shopfront hidden for now — may return later (Liam 2026-11-02). The tab's
    // content/route stay; it's just dropped from the tab band.
    // const shopfront: TabBandTab = { key: 'storefront', label: 'Shopfront' };
    // AI Assist — the catalogue extractor. Platform admin (cross-org), OR platform
    // STAFF acting AS this org (own-org self-serve, for onboarding). A real supplier
    // owner doesn't see it yet (option ii — supplier self-onboarding comes later).
    const ai: TabBandTab[] = this.canAiAssist() ? [{ key: 'ai', label: 'AI Assist' }] : [];
    if (this.isPlatformAdmin()) {
      return [{ key: 'profile', label: 'Profile' }, items, ...ai];
    }
    return this.isOwner()
      ? [{ key: 'profile', label: 'Profile' }, items, ...ai]
      : [items];
  });

  /** Platform staff — home org is Ballpark, survives a context switch. */
  protected readonly isPlatformStaff = computed(() => this.auth.isPlatformStaff());
  /** Who gets AI Assist: platform admin (cross-org), or platform staff acting AS
   *  this org (self-serve own-org). Drives the tab + its selfServe wiring. */
  protected readonly canAiAssist = computed(() => this.isPlatformAdmin() || (this.isOwner() && this.isPlatformStaff()));

  private readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });

  /** Active tab. Owner's own page is items-only (no band) → 'store', unchanged.
   *  Non-owner: explicit ?tab= wins (profile falls back to storefront for
   *  non-admins who have no editable surface); default landing = profile for a
   *  platform admin, else the public storefront (pV2-SUPPLIER-TABS-3-01). */
  protected readonly tab = computed(() => {
    // Who has which tab: Profile = owner (acting-as) or platform admin; AI = admin only.
    const canProfile = this.isOwner() || this.isPlatformAdmin();
    const q = this.query().get('tab');
    if (q === 'store' || q === 'storefront') return q; // ?tab=storefront still resolves (tab hidden, Liam 2026-11-02)
    if (q === 'ai') return this.canAiAssist() ? 'ai' : 'store';
    if (q === 'profile') return canProfile ? 'profile' : 'store';
    // Default landing (Shopfront hidden): owner → My Shop; admin → Profile; agent/public → Shop.
    if (this.isOwner()) return 'store';
    return this.isPlatformAdmin() ? 'profile' : 'store';
  });

  /** Back walks the drill in reverse (QC): Store → Storefront (same route,
   *  params cleared by the hero's plain routerLink) → wherever you came from.
   *  The storefront leaf pops history so it returns to the actual entry point
   *  — the project supplier fan-out (with its category selected) or the
   *  global marketplace — rather than always /marketplace (INBOX-02 QC). The
   *  owner (no storefront tab) goes straight back Home. */
  protected readonly heroBack = computed(() => {
    if (this.isOwner()) return { label: 'Back', href: '/home', history: true };
    return this.tab() === 'store'
      ? { label: 'Back', href: `/suppliers/${this.store.pinnedSupplierId() ?? ''}`, history: true }
      : { label: 'Back', href: '/marketplace', history: true };
  });

  /** Skips entirely until :id resolves — no empty-id fetch (audit C1). Folds
   *  catalogue.rev() (like `subcats`) so a reclassify / add-item re-runs it — the
   *  storeDetail feeds the My Shop TOP-LEVEL rail + counts + Shopfront nav, which
   *  otherwise went stale after a mutation until a hard refresh (audit A2). */
  protected readonly detail = resource({
    params: () => {
      const id = this.store.pinnedSupplierId();
      return id ? { id, scope: this.tab() === 'storefront' ? ('public' as const) : null, rev: this.catalogue.rev() } : undefined;
    },
    loader: ({ params }) => this.catalogue.supplierDetail(params.id, params.scope),
  });

  /** Owner mode (pV2-STORE-01) — the viewer's own-org storefront. Unlocks
   *  "Add product" + per-item Edit; hides the favourite heart. */
  protected readonly isOwner = computed(() => {
    // The URL param may be the org UUID OR the human handle now (pV2-BPIN-01), so
    // match the viewer's org by EITHER (no dependency on the loaded detail, which
    // would cycle through tab()). State stays id-based (EP-00021).
    const id = this.store.pinnedSupplierId();
    const u = this.auth.user();
    return !!id && (u?.activeOrgId === id || u?.activeOrgHandle === id);
  });

  /** Wishlist (favourite) is a buyer action — agency viewers only. */
  protected readonly isAgent = computed(() => this.auth.user()?.activeOrgType === 'agency');
  /** Platform admin (ballpark) — edits this org's Profile tab in place. */
  protected readonly isPlatformAdmin = computed(() => this.auth.user()?.activeOrgType === 'ballpark');

  /** Hero eyebrow (uppercased by the hero) — "My Shop" for the owner, else a
   *  stable "Supplier" (the three tabs now name the surface; a fixed "Storefront"
   *  eyebrow read oddly above a Profile/Shopfront/Shop band). */
  protected readonly heroEyebrow = computed(() => (this.isOwner() ? 'My Shop' : 'Supplier'));

  /** The storefront's subcat-card grid rows (pV2-CARDS-01 QC #5). */
  protected readonly subcats = resource({
    params: () => {
      const id = this.store.pinnedSupplierId();
      // Fold catalogue.rev() into the params so a reclassify / add-item (which bumps
      // rev via invalidate) re-runs this resource — otherwise the My Shop rail shows a
      // newly-populated subcategory only after a hard refresh (Liam 2026-10-28).
      return id ? { id, scope: this.tab() === 'storefront' ? ('public' as const) : null, rev: this.catalogue.rev() } : undefined;
    },
    loader: ({ params }) => this.catalogue.supplierSubcategories(params.id, params.scope),
  });

  /** The FULL active taxonomy (structure only) for the owner's My Shop rail — lets the
   *  owner drill into and file items under categories they don't yet stock. Fetched only
   *  in owner mode; folds catalogue.rev() so a category created elsewhere shows without a
   *  hard refresh. The rail computeds overlay this supplier's own counts (pV2-STORE-CAT-DISPLAY-02). */
  protected readonly tree = resource({
    params: () => (this.isOwner() ? { rev: this.catalogue.rev() } : undefined),
    loader: () => this.catalogue.categoryTree(),
  });

  /** After an extract pull adds items, invalidate the catalogue (bumps rev) so the
   *  rail's category/subcat counts refresh too — not just the grid (Liam 2026-10-28). */
  protected onItemsChanged(): void {
    this.catalogue.invalidate();
    this.store.reloadItems();
  }

  protected setTab(tab: string): void {
    // Reset the shopfront menu state so returning to Shopfront shows the category
    // cards again (not a stale in-place selection).
    this.openCat.set(null);
    this.shopBrowse.set(null);
    // Re-arm the What's Hot default so re-entering the Shopfront lands on it again.
    this.hotDefaultArmed = true;
    // Explicit key for all three surfaces (profile / storefront / store) so deep
    // links are unambiguous; CLEAR the whole browse state on tab switch so a
    // filter set in My Shop (search / price / tier / status / active / drill) never
    // leaks into the public Shopfront query and empties it — each tab starts clean.
    this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams: {
          tab,
          cat: null, sub: null, sub2: null, tag: null, item: null,
          q: null, price: null, tier: null, status: null, active: null,
        },
        queryParamsHandling: 'merge',
      })
      .catch((err) => console.warn('[SupplierDetail] navigation failed', err));
  }

  protected openStore(catId: string | null): void {
    this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams: { tab: 'store', cat: catId, item: null },
        queryParamsHandling: 'merge',
      })
      .catch((err) => console.warn('[SupplierDetail] navigation failed', err));
  }

  /** Shopfront category menu (pV2-STOREFRONT-MENU-01) — the full-bleed band under
   *  the brand image. openCat = the open dropdown; shopBrowse = the in-place
   *  selection (title/tagline shown above the grid, null = show category cards). */
  protected readonly openCat = signal<string | null>(null);
  protected readonly shopBrowse = signal<{ title: string; tagline: string | null } | null>(null);
  protected toggleCat(id: string): void { this.openCat.update((v) => (v === id ? null : id)); }

  /** pV2-STORE-WHATS-HOT-01 — does this store have any "What's Hot" items? */
  protected hasHot(sup: SupplierDetail): boolean { return (sup.hotCount ?? 0) > 0; }
  /** The What's Hot menu link is the active one when the ?tag= filter is on it. */
  protected readonly isHotSelected = computed(() => this.store.tagFilter() === WHATS_HOT);

  /** What's Hot menu click / default landing — browse this store's hot items in place.
   *  `replace` avoids adding a history entry when it's the automatic default. */
  protected shopPickHot(replace = false): void {
    this.shopBrowse.set({ title: "What's Hot", tagline: null });
    this.openCat.set(null);
    this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams: { tab: 'storefront', cat: null, sub: null, tag: WHATS_HOT, item: null },
        queryParamsHandling: 'merge',
        replaceUrl: replace,
      })
      .catch((err) => console.warn('[SupplierDetail] navigation failed', err));
  }

  /** Default the shopfront to What's Hot the first time you land on it for a store
   *  that has hot items (Liam: "when you go into a store it defaults to What's Hot").
   *  One-shot per storefront entry; re-armed by setTab so returning re-defaults, but
   *  an explicit pick (All items / a category) sticks. */
  /** Shopfront is the public brand page: it shows the PUBLIC item set (approved
   *  + active) for EVERY viewer, so an owner/admin preview matches what a
   *  customer sees. The Shop (management) tab keeps the viewer-scoped set. */
  private readonly publicViewEffect = effect(() => {
    this.store.publicView.set(this.tab() === 'storefront');
  });

  private hotDefaultArmed = true;
  private readonly hotDefaultEffect = effect(() => {
    const sup = this.detail.value();
    if (!sup || !this.hotDefaultArmed || this.tab() !== 'storefront') return;
    const q = this.query();
    const hasSelection = q.get('cat') || q.get('sub') || q.get('tag') || q.get('item');
    if (this.hasHot(sup) && !hasSelection) {
      this.hotDefaultArmed = false;
      this.shopPickHot(true);
    }
  });

  /** Close the open mega-menu on any click outside the menu band (the band's own
   *  buttons live inside .bp-shopfront-menu, so their toggle survives). */
  protected onDocumentClick(ev: MouseEvent): void {
    if (!this.openCat()) return;
    const target = ev.target as HTMLElement | null;
    if (!target?.closest('.bp-shopfront-menu')) this.openCat.set(null);
  }

  /** Categories the supplier actually has items in — the nav links. */
  protected shopNavCats(sup: SupplierDetail) {
    return sup.categories.filter((c) => c.count > 0);
  }

  /** The single category a supplier sells in (else null). When there's exactly one,
   *  the menu promotes its subcategories to the top level (Liam). */
  protected shopSoleCat(sup: SupplierDetail): { id: string; name: string; count: number } | null {
    const cats = this.shopNavCats(sup);
    return cats.length === 1 ? cats[0] : null;
  }

  /** Subcategories of the sole category — the menu links in single-category mode. */
  protected shopSoleSubcats(sup: SupplierDetail): SupplierSubcategory[] {
    const cat = this.shopSoleCat(sup);
    if (!cat) return [];
    return (this.subcats.value() ?? [])
      .filter((s) => !s.isCatchAll && s.parentId === cat.id && s.count > 0)
      .sort((a, b) => (a.sortOrder ?? 999999) - (b.sortOrder ?? 999999) || a.name.localeCompare(b.name));
  }

  /** Subcat card click → browse in place on the shopfront (not a jump to the Shop tab).
   *  Catch-all cards carry the category id and drill cat-only. */
  protected browseSubcatCard(sub: SupplierSubcategory): void {
    this.shopPick(sub.parentId, sub.isCatchAll ? null : sub.id, sub.name, sub.tagline);
  }

  /** Mega-menu model for the open category: one column per L2 subcategory (with
   *  live items), each holding its L3 children. Sourced from the org-scoped
   *  subcategories feed (it emits every node in each item's chain). */
  protected shopMenu(sup: SupplierDetail) {
    const open = this.openCat();
    if (!open) return null;
    const cat = sup.categories.find((c) => c.id === open);
    if (!cat) return null;
    const subs = this.subcats.value() ?? [];
    const l2s = subs
      .filter((s) => !s.isCatchAll && s.parentId === cat.id && s.count > 0)
      .sort((a, b) => (a.sortOrder ?? 999999) - (b.sortOrder ?? 999999) || a.name.localeCompare(b.name));
    if (!l2s.length) return null;
    return {
      categoryId: cat.id,
      columns: l2s.map((l2) => ({
        l2,
        children: subs
          .filter((s) => s.parentId === l2.id && s.count > 0)
          .sort((a, b) => (a.sortOrder ?? 999999) - (b.sortOrder ?? 999999) || a.name.localeCompare(b.name)),
      })),
    };
  }

  /** A menu click: remember the selection (title/tagline above the grid), close the
   *  dropdown, and browse this supplier's items in place. */
  protected shopPick(categoryId: string | null, subcategoryId: string | null, title: string, tagline: string | null = null): void {
    this.shopBrowse.set({ title, tagline });
    this.openCat.set(null);
    this.openStoreBrowse({ categoryId, subcategoryId });
  }

  /** Shopfront category menu drill (pV2-STOREFRONT-MENU-01): the mega-menu emits
   *  a resolved {categoryId, subcategoryId} (subcategoryId may be an L2 or an L3),
   *  so navigate the Store tab straight to it. Both null = "All items". */
  protected openStoreBrowse(e: { categoryId: string | null; subcategoryId: string | null }): void {
    // Stay on the shopfront (tab:'storefront') — set the store's cat/sub so it loads
    // this supplier's items, which the panel renders inline (pV2-STOREFRONT-MENU-01).
    this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams: { tab: 'storefront', cat: e.categoryId, sub: e.subcategoryId, tag: null, item: null },
        queryParamsHandling: 'merge',
      })
      .catch((err) => console.warn('[SupplierDetail] navigation failed', err));
  }

  /** Item click → Quick View. URL-is-state (BE-00150): the open item rides the store's
   *  ?item param (store.selectedItem re-derives it + the grid highlights selectedId), so
   *  Edit → Back reopens the Quick View it came from. No local signal to lose on nav. */
  protected openQuickView(itemId: string): void {
    this.store.selectItem(itemId);
  }

  /** pV2-STORE-QUICKEDIT-01 — the My Shop card's Edit pencil opens the inline Quick Edit dialog
   *  on that item (resolved from the loaded grid). Closing clears it; the dialog itself refreshes
   *  the grid once on close when edits were made. */
  protected readonly editItem = signal<CatalogueItem | null>(null);
  /** A brand-new quick-add opens as an id-less DRAFT (no row minted) — exactly like the full
   *  editor, which only creates once the owner gives it a name. The inline edits the owner makes
   *  arrive as `patch` events and are held here until Save; the row is created on Save, and only
   *  if it has a name ("no name, no row"). null ⇒ the dialog is editing an EXISTING item, which
   *  self-persists each edit (so there is nothing to hold and nothing to create on close). */
  private readonly pendingDraft = signal<Partial<StoreItemWrite> | null>(null);
  /** A brand-new draft's OPTION setup (variants/bundle + unit/attributes), emitted by the dialog on
   *  Save — a draft can't self-persist options (no id), so we fold unit/attributes into the create
   *  body and save the child rows against the new id after create (Liam 2026-12-16). */
  protected readonly pendingDraftOptions = signal<DraftOptions | null>(null);
  private addCategory: string | null = null;
  protected openQuickEdit(itemId: string): void {
    this.pendingDraft.set(null);
    this.pendingDraftOptions.set(null);
    this.addCategory = null;
    this.editItem.set(this.store.items().find((i) => i.id === itemId) ?? null);
  }
  /** Hold a brand-new draft's inline edits until Save. The dialog only self-persists items that
   *  already have an id; an id-less draft emits every change as `patch` (name, description, price,
   *  photo), which we accumulate into the create body. */
  protected onDraftPatch(fields: Record<string, unknown>): void {
    this.pendingDraft.update((d) => ({ ...(d ?? {}), ...(fields as Partial<StoreItemWrite>) }));
  }
  /** Close the Quick Edit dialog. For a brand-new add draft, Save (discard=false) creates the row
   *  from the held fields — but only if it has a name (no name ⇒ no row, same rule as the full
   *  editor); Cancel / X / click-outside just drops the draft (nothing was minted, nothing to
   *  delete). An existing item self-persists, so either way we just close and refresh the grid. */
  protected closeQuickEdit(discard: boolean): void {
    const draft = this.pendingDraft();
    const opts = this.pendingDraftOptions();
    const cat = this.addCategory;
    this.pendingDraft.set(null);
    this.pendingDraftOptions.set(null);
    this.addCategory = null;
    const name = draft !== null ? String(draft.name ?? '').trim() : '';
    const willCreate = draft !== null && !discard && !!name && !!cat;
    if (!willCreate) {
      // Cancel / no name (draft dropped — nothing minted), or an existing item (self-persisted) —
      // either way just close and, for an existing item, reflect its edits in the grid.
      this.editItem.set(null);
      if (draft === null) this.store.reloadItems();
      return;
    }
    // Save on a brand-new draft → create the row, then close. Options can't self-persist on a draft
    // (no id), so the dialog handed them over: unit + attributes fold into the create body; the
    // variant/bundle child rows save against the new id once it exists (Liam 2026-12-16).
    this.editItem.set(null);
    this.quickAddBusy.set(true);
    const body: StoreItemWrite = {
      ...draft!, name, category_id: cat!, approval_status: 'draft',
      ...(opts ? {
        attributes: { ...((draft!.attributes as Record<string, unknown>) ?? {}), ...opts.attributes },
        unit: opts.unit, time_unit: opts.timeUnit,
      } : {}),
    };
    this.storeItems.create(body).subscribe({
      next: (created) => {
        const saves: Observable<unknown>[] = [];
        if (opts?.variants?.length) saves.push(this.storeItems.saveVariants(created.id, opts.variants));
        if (opts?.bundleParts?.length) saves.push(this.storeItems.saveBundleParts(created.id, opts.bundleParts));
        // Best-effort children: the row exists either way; a child-save failure just means the grid
        // reload shows the item without its options rather than a phantom row. invalidate() (not
        // reloadItems) busts the catalogue session cache AND bumps rev so the grid re-fetches the new
        // row — reloadItems alone re-ran the loader but hit the cached page, so the item only showed
        // after a manual refresh (Liam 2026-12-16).
        const done = () => { this.quickAddBusy.set(false); this.catalogue.invalidate(); };
        if (saves.length) forkJoin(saves).subscribe({ next: done, error: done });
        else done();
      },
      error: (err: unknown) => {
        this.quickAddBusy.set(false);
        // A genuine duplicate name (409) is the only expected failure now the placeholder is
        // gone — surface it instead of failing silently (never a phantom row).
        this.messages.add((err as { status?: number })?.status === 409
          ? { severity: 'warn', summary: 'That name is already taken', detail: `You already have an item called “${name}”. Give this one a different name.`, life: 6000 }
          : { severity: 'error', summary: 'Could not create the item', detail: 'Please try again.', life: 6000 });
        this.store.reloadItems();
      },
    });
  }

  /** pV2-STORE-QUICKEDIT-01 (prototype) — quick-add: create a blank draft in the drilled
   *  category (falling back to one the shop already uses), then open it in the Quick Edit dialog
   *  so the owner fills it in inline. No category to resolve (brand-new shop at the top level) →
   *  fall back to the full editor page, which has the category picker. */
  protected readonly quickAddBusy = signal(false);
  protected openQuickAdd(): void {
    const sup = this.detail.value();
    if (!sup || this.quickAddBusy()) return;
    const cat = this.newProductParams()['category'] || this.store.items()[0]?.categoryId || this.store.categories()[0]?.id;
    if (!cat) { void this.router.navigate(['/store/items/new'], { queryParams: this.newProductParams() }); return; }
    // Open a BLANK, id-less draft — no row is minted. The owner names it inline and we create it
    // on Save (see onDraftPatch / closeQuickEdit). This mirrors the full editor and removes the
    // old "Untitled item N" placeholder, which collided on the per-org unique name index
    // (items_org_name_uidx) whenever one already existed off-screen (Liam 2026-12-15).
    const catName = this.store.categories().find((c) => c.id === cat)?.name ?? null;
    this.addCategory = cat;
    this.pendingDraft.set({});
    this.pendingDraftOptions.set(null);
    this.editItem.set({
      id: '', bpin: null, name: '',
      description: null, installDescription: null, basePrice: null, unit: null, coverUrl: null,
      categoryId: cat, categoryName: catName,
      supplierId: sup.id, supplierName: sup.name, supplierCity: sup.city ?? null,
      ownedByActiveOrg: true, approvalStatus: 'draft', isActive: false,
    } as CatalogueItem);
  }

  /** A strip row from (id, name, count). Keeps the three rail levels + the two view
   *  modes in one shape (empty nodes carry count 0; the strip hides a 0 badge). */
  private toStripRow(id: string, name: string, count: number): CategoryInfo {
    return { id, name, count, tagline: null, iconName: null, isActive: true, sortOrder: null };
  }

  /** This supplier's own count per subcategory node (0 when they stock none) — the
   *  overlay the owner rail puts on the full-taxonomy structure. Catch-all rows excluded
   *  (they surface at the macro level, not as a drillable node). */
  private ownedSubCount(): Map<string, number> {
    return new Map((this.subcats.value() ?? []).filter((s) => !s.isCatchAll).map((s) => [s.id, s.count] as const));
  }

  /** The FULL active taxonomy rows under a parent (null ⇒ top-level macros), with this
   *  supplier's own count overlaid (0 where unused). The owner rail's structure at one level. */
  private fullRowsFor(parentId: string | null): CategoryInfo[] {
    const tree = this.tree.value() ?? [];
    if (parentId === null) {
      const ownedCount = new Map((this.detail.value()?.categories ?? []).map((c) => [c.id, c.count] as const));
      return tree.filter((n) => n.parentId === null).map((n) => this.toStripRow(n.id, n.name, ownedCount.get(n.id) ?? 0));
    }
    const owned = this.ownedSubCount();
    return tree.filter((n) => n.parentId === parentId).map((n) => this.toStripRow(n.id, n.name, owned.get(n.id) ?? 0));
  }

  /** Collapse a level to the owned rows unless it's expanded (user toggle) or its owned view is
   *  empty (force-expand so a drilled-into, unused branch never shows a blank rail). */
  private levelRows(key: string, full: CategoryInfo[]): CategoryInfo[] {
    const owned = full.filter((r) => r.count > 0);
    return this.expandedKeys().has(key) || owned.length === 0 ? full : owned;
  }

  /** Drill-down rail — the subcategories of the SELECTED macro. OWNER (My Shop): stocked subs by
   *  default, "Show more" reveals the macro's full active taxonomy (own counts overlaid) so they
   *  can drill into and add to an unused subcategory. SHOPPER/Shopfront: only subcategories the
   *  supplier stocks, count-scoped, as before (pV2-STORE-CAT-DISPLAY-01/02). */
  protected readonly storeSubcategories = computed<CategoryInfo[]>(() => {
    const cat = this.store.categoryId();
    if (!cat) return [];
    if (this.isOwner()) return this.levelRows(cat, this.fullRowsFor(cat));
    return (this.subcats.value() ?? [])
      .filter((s) => !s.isCatchAll && s.parentId === cat && s.count > 0)
      .map((s) => this.toStripRow(s.id, s.name, s.count));
  });

  /** 3rd rail level — the selected subcategory's children. OWNER: stocked children + "Show more"
   *  → the full active taxonomy at this level; SHOPPER: only the children the supplier stocks. */
  protected readonly storeSubSubcategories = computed<CategoryInfo[]>(() => {
    const sub = this.store.subcategoryId();
    if (!sub) return [];
    if (this.isOwner()) return this.levelRows(sub, this.fullRowsFor(sub));
    return (this.subcats.value() ?? [])
      .filter((s) => !s.isCatchAll && s.parentId === sub && s.count > 0)
      .map((s) => this.toStripRow(s.id, s.name, s.count));
  });

  /** Top-level rail. OWNER (My Shop): stocked macros by default, "Show more" reveals every active
   *  top-level macro (own counts overlaid) so they can file an item under a category they've never
   *  used — consistent with the sub levels (pV2-STORE-CAT-DISPLAY-02). SHOPPER/Shopfront: only the
   *  macros this supplier stocks, as before. */
  protected storeCategories(sup: SupplierDetail) {
    if (!this.isOwner()) {
      return sup.categories.filter((c) => c.count > 0).map((c) => this.toStripRow(c.id, c.name, c.count));
    }
    return this.levelRows('ROOT', this.fullRowsFor(null));
  }

  protected categoryName(sup: SupplierDetail, id: string): string {
    return sup.categories.find((c) => c.id === id)?.name ?? '';
  }

  protected supplierTotal(sup: SupplierDetail): number {
    return sup.categories.reduce((sum, c) => sum + c.count, 0);
  }

}
