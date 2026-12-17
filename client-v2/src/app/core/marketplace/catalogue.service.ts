import { Injectable, inject, signal } from '@angular/core';
import { Observable, firstValueFrom, tap } from 'rxjs';
import { ApiService } from '../api.service';
import {
  CatalogueItem,
  CatalogueSupplier,
  CategoryInfo,
  CategoryTreeNode,
  CategoryUpdate,
  FavouriteIds,
  ItemsQuery,
  Paginated,
  SupplierDetail,
  SupplierOption,
  SupplierSubcategory,
} from '../../shared/catalogue/catalogue.types';

/** pV2-MARKET-00/06a — catalogue reads + platform-admin curation writes.
 *  The ONE marketplace HTTP choke point, with the §4 session cache:
 *  reads are memoised by URL; the cache busts on (a) page reload (it's
 *  in-memory), (b) any successful WRITE through this service, (c) an
 *  explicit invalidate() from future write surfaces (/store, image
 *  uploads). See pV2-06-angular-architecture.md §"Roundtrip budget". */
@Injectable({ providedIn: 'root' })
export class CatalogueService {
  private readonly api = inject(ApiService);

  /** Session cache: URL → resolved payload. Promise-based so concurrent
   *  identical requests share one flight. */
  private readonly cache = new Map<string, Promise<unknown>>();

  /** Bumped on every invalidate — resources that include `rev()` in their params
   *  re-run when a write happens, so newly added items/categories appear WITHOUT a
   *  page refresh (the cache clear alone doesn't re-trigger a live resource). */
  readonly rev = signal(0);

  /** Bust every cached read — call after ANY catalogue write. */
  invalidate(): void {
    this.cache.clear();
    this.rev.update((v) => v + 1);
  }

  /** Stable cache key: sort params so logically identical queries never
   *  double-cache (audit H5 — fragile under future param reordering). */
  private stableUrl(path: string, params: URLSearchParams): string {
    const sorted = new URLSearchParams([...params.entries()].sort(([a], [b]) => a.localeCompare(b)));
    const qs = sorted.toString();
    return qs ? path + '?' + qs : path;
  }

  private cached<T>(url: string, fetcher: () => Observable<T>): Promise<T> {
    let hit = this.cache.get(url) as Promise<T> | undefined;
    if (!hit) {
      hit = firstValueFrom(fetcher());
      // A failed flight must not poison the cache — evict on rejection.
      hit.catch(() => this.cache.delete(url));
      this.cache.set(url, hit);
    }
    return hit;
  }

  /** Top-level categories + counts — the browse rail. `status` scopes the counts to
   *  match the item grid (admin Approvals passes 'pending'); omit for the live set.
   *  The server admin-gates the status scope, so a non-admin value is ignored. */
  categories(status?: string | null): Promise<CategoryInfo[]> {
    const url = `/api/marketplace/categories${status ? `?status=${encodeURIComponent(status)}` : ''}`;
    return this.cached(url, () => this.api.get<CategoryInfo[]>(url));
  }

  /** One page of the browse grid (born paginated — PAGE_SIZE 48). */
  items(query: ItemsQuery): Promise<Paginated<CatalogueItem>> {
    const params = new URLSearchParams();
    if (query.cat) params.set('cat', query.cat);
    if (query.sub) params.set('sub', query.sub);
    if (query.q) params.set('q', query.q);
    if (query.priceMin != null) params.set('priceMin', String(query.priceMin));
    if (query.priceMax != null) params.set('priceMax', String(query.priceMax));
    if (query.tier) params.set('tier', query.tier);
    if (query.supplier) params.set('supplier', query.supplier);
    if (query.status) params.set('status', query.status);
    if (query.active) params.set('active', query.active);
    if (query.image) params.set('image', query.image);
    if (query.scope) params.set('scope', query.scope);
    if (query.tag) params.set('tag', query.tag);
    if (query.parent) params.set('parent', query.parent);
    if (query.offset) params.set('offset', String(query.offset));
    const url = this.stableUrl('/api/marketplace/items', params);
    return this.cached(url, () => this.api.get<Paginated<CatalogueItem>>(url));
  }

  /** Subcategories of a category + counts (browse strip drill). `status` scopes the
   *  counts to match the grid (admin Approvals passes 'pending'); server admin-gated. */
  subcategories(categoryId: string, status?: string | null): Promise<CategoryInfo[]> {
    const url = `/api/marketplace/categories/${categoryId}/subcategories${status ? `?status=${encodeURIComponent(status)}` : ''}`;
    return this.cached(url, () => this.api.get<CategoryInfo[]>(url));
  }

  /** The FULL active catalogue taxonomy as a flat list (id + parentId at every level),
   *  NO counts — STRUCTURE only. Powers the owner's My Shop rail "Show all categories"
   *  so a supplier can file an item under a category they don't yet stock; the rail
   *  overlays this supplier's own counts. Cached + rev-busted like the rest. */
  categoryTree(): Promise<CategoryTreeNode[]> {
    return this.cached('/api/marketplace/categories/tree', () => this.api.get<CategoryTreeNode[]>('/api/marketplace/categories/tree'));
  }

  /** pV2-BUILDUP-03 — cost-group categories (the active children of the top-level
   *  "Component" category) for the build-up/estimate panel. No item-count filter,
   *  so empty cost-groups still show. */
  componentCategories(): Promise<CategoryInfo[]> {
    return this.cached('/api/marketplace/component-categories', () => this.api.get<CategoryInfo[]>('/api/marketplace/component-categories'));
  }

  /** One page of the suppliers browse (pV2-06d — same envelope). */
  suppliers(query: { cat?: string | null; q?: string | null; offset?: number }): Promise<Paginated<CatalogueSupplier>> {
    const params = new URLSearchParams();
    if (query.cat) params.set('cat', query.cat);
    if (query.q) params.set('q', query.q);
    if (query.offset) params.set('offset', String(query.offset));
    const url = this.stableUrl('/api/marketplace/suppliers', params);
    return this.cached(url, () => this.api.get<Paginated<CatalogueSupplier>>(url));
  }

  /** The storefront projection (pV2-06d). `scope='public'` forces the public
   *  item set for the counts/hotCount (the Shopfront preview — every viewer sees
   *  only categories with active+approved items). Cached per (id, scope). */
  supplierDetail(id: string, scope?: 'public' | null): Promise<SupplierDetail> {
    const url = `/api/marketplace/suppliers/${id}${scope === 'public' ? '?scope=public' : ''}`;
    return this.cached(url, () => this.api.get<SupplierDetail>(url));
  }

  /** The storefront's subcat-card grid rows (pV2-CARDS-01 QC #5). `scope='public'`
   *  forces public counts so empty (pending-only) subcats don't show on the Shopfront. */
  supplierSubcategories(id: string, scope?: 'public' | null): Promise<SupplierSubcategory[]> {
    const url = `/api/marketplace/suppliers/${id}/subcategories${scope === 'public' ? '?scope=public' : ''}`;
    return this.cached(url, () => this.api.get<SupplierSubcategory[]>(url));
  }

  /** The active org's favourite ids. UNCACHED — toggles must read fresh. */
  favourites(): Observable<FavouriteIds> {
    return this.api.get<FavouriteIds>('/api/marketplace/favourites');
  }

  /** Toggle a favourite for the active org; resolves the new state. */
  toggleFavourite(type: 'item' | 'supplier', refId: string): Observable<{ favourited: boolean }> {
    return this.api.post<{ favourited: boolean }>('/api/marketplace/favourites', { type, refId });
  }

  /** Suppliers with active items — the filter dropdown (pV2-06c). */
  supplierOptions(): Promise<SupplierOption[]> {
    return this.cached('/api/marketplace/suppliers/options', () =>
      this.api.get<SupplierOption[]>('/api/marketplace/suppliers/options')
    );
  }

  /** Every top-level category incl. inactive — the curation table
   *  (server-gated to platform admins). Uncached: the table is the live
   *  editing surface. */
  adminCategories(parent?: string): Observable<CategoryInfo[]> {
    // URLSearchParams like every other builder (closing audit: raw
    // interpolation was the one inconsistent URL in this service).
    const path = '/api/marketplace/categories/all';
    if (!parent) return this.api.get<CategoryInfo[]>(path);
    const params = new URLSearchParams([['parent', parent]]);
    return this.api.get<CategoryInfo[]>(`${path}?${params.toString()}`);
  }

  /** Curation update; resolves to the fresh row (with live count). Busts
   *  the read cache so an open marketplace tab refetches truth. */
  updateCategory(id: string, patch: CategoryUpdate): Observable<CategoryInfo> {
    return this.api
      .patch<CategoryInfo>(`/api/marketplace/categories/${id}`, patch)
      .pipe(tap(() => this.invalidate()));
  }

  /** Create a taxonomy node — top-level (no parentId) or a child of another node
   *  (subcategory / sub-subcategory). Resolves to the fresh row. Admin-gated. */
  createCategory(name: string, parentId?: string | null): Observable<CategoryInfo> {
    return this.api
      .post<CategoryInfo>('/api/marketplace/categories', { name, parentId: parentId ?? null })
      .pipe(tap(() => this.invalidate()));
  }

  /** Soft-delete a taxonomy node. Subtree-aware: without cascade the server refuses a
   *  non-empty node (409 { error:'not_empty', subcats, items }); with cascade it removes
   *  the whole subtree + its items. Admin-gated. */
  deleteCategory(id: string, cascade = false): Observable<{ deleted: boolean; subcats: number; items: number }> {
    return this.api
      .delete<{ deleted: boolean; subcats: number; items: number }>(`/api/marketplace/categories/${id}${cascade ? '?cascade=true' : ''}`)
      .pipe(tap(() => this.invalidate()));
  }

  /** Reparent a node (parentId null → top-level). Server re-levels the subtree, guards
   *  the 3-level depth (409 { error:'too_deep' }), and repoints items on a top change. */
  moveCategory(id: string, parentId: string | null): Observable<{ moved: boolean; level: number }> {
    return this.api
      .patch<{ moved: boolean; level: number }>(`/api/marketplace/categories/${id}/move`, { parentId })
      .pipe(tap(() => this.invalidate()));
  }
}
