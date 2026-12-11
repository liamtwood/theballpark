import { Injectable, inject } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { ApiService } from '../api.service';
import { CatalogueService } from '../marketplace/catalogue.service';
import { GalleryImage } from '../media/media.types';
import { ComponentsResponse, ComponentInput, ComponentRow } from '../projects/project.service';

/** pV2-STORE-VARIANT-CHILDREN-01 — a variant CHILD item. Row = server shape; Input =
 *  what the editor sends (cost/capacity/colour flattened; server maps to columns +
 *  attributes). */
export interface VariantRow {
  id: string;
  bpin?: string | null;
  name: string;
  description: string | null;
  base_price: number | string | null;
  unit: string | null;
  serves: number | null;
  time_unit?: string | null;
  lead_time_days?: number | string | null; // per-part lead time (pV2-ADDONS-02 Details)
  attributes:
    | ({ color?: string | null; capacity?: number | null; size?: string | null; qty?: number | string | null; lock?: boolean | null;
         source_item_id?: string | null; variant_id?: string | null }
        & Partial<Record<'measurements' | 'materials' | 'style' | 'features' | 'specifications', { label: string; value: string }[]>>)
    | null;
  images: GalleryImage[] | null;
}
export interface VariantInput {
  id?: string;
  name: string;
  description?: string | null;
  cost?: number | null;
  qty?: number | string | null;
  lock?: boolean;
  leadTime?: number | string | null;
  groups?: Record<string, { label: string; value: string }[]>;
  unit?: string | null;
  serves?: number | null;
  capacity?: number | null;
  timeUnit?: string | null;
  size?: string | null;
  color?: string | null;
  images?: GalleryImage[];
  // pV2-ADDONS-BUNDLE-REF-01 — back-links when the part was curated from a catalogue item.
  sourceItemId?: string | null;
  variantId?: string | null;
}

/** The editable item row (pV2-STORE-01) — the full item as the editor sees it. */
export interface StoreItem {
  id: string;
  /** Immutable Ballpark ID (BPIN) — server-generated, read-only (pV2-BPIN-01). */
  bpin?: string | null;
  org_id: string;
  /** ONE home category at any depth (0015 — no subcategory axis). */
  category_id: string;
  /** Legacy — the axis was dropped; kept optional for back-compat reads. */
  subcategory_id?: string | null;
  name: string;
  description: string | null;
  base_price: number | string | null;
  /** The installation cost (separate line from base_price). */
  install_cost: number | string | null;
  /** "Included Services" — what the install covers. */
  install_description: string | null;
  /** How install_cost applies: per_order | per_item | percentage (null = per_item). */
  install_unit: string | null;
  /** Legacy free-text coverage — dropped in 0015; optional for back-compat. */
  location_coverage?: string | null;
  /** ISO-4217 — defaults to the supplier's org currency. */
  currency: string | null;
  unit: string | null;
  /** v0.2.0 unit-driven: platter pack size (how many guests one unit serves). */
  serves: number | null;
  /** v0.2.0 unit-driven: time granularity (time_unit codelist) when unit = time. */
  time_unit: string | null;
  lead_time_days: number | null;
  /** Derived hero (image_url column dropped — server computes from images[hero]). */
  image_url: string | null;
  images: GalleryImage[];
  tags: string[];
  /** Extract identity (sku/product_id dedup; pairs with attributes._source). */
  external_url?: string | null;
  /** Item quality/merchandising tier (item_tier codelist code) — nullable. */
  tier: string | null;
  /** item type (variant/addon/component) — dormant; null for a normal item. */
  type?: string | null;
  approval_status: string;
  /** Visibility lifecycle — new/active/retired (0015). isActive = status==='active'. */
  status?: string;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string;
  // pV2-STORE-ITEM-INDEX-VIEW-01 — read-only classification (getById returns
  // these): resolved category/subcategory names + the structured dimension tags.
  category_name?: string | null;
  subcategory_name?: string | null;
  item_tags?: { tag_id: string; dimension: string; label: string }[];
  /** JSON bag — measurements (dimensions[]) + volume pricing (price_tiers[]),
   *  plus any classifier/other keys (pV2-STORE-ITEM-MEASURE-VOLUME-01). */
  attributes?: Record<string, unknown> | null;
}

/** What the editor sends on save. The supplier sets `approval_status` to either
 *  `draft` (Save Draft) or `pending` (Submit for Approval); visibility
 *  (`is_active`) stays server-controlled — an item only goes live once a
 *  ballpark admin approves it. */
export interface StoreItemWrite {
  name: string;
  category_id: string;
  subcategory_id?: string | null;
  description?: string | null;
  base_price?: number | null;
  /** The installation cost (separate line from base_price). */
  install_cost?: number | null;
  install_description?: string | null;
  install_unit?: string | null;
  location_coverage?: string | null;
  /** ISO-4217 — server defaults to the supplier's org currency if omitted. */
  currency?: string | null;
  unit?: string | null;
  serves?: number | null;
  /** v0.2.0 unit-driven: time granularity (time_unit codelist) when unit = time. */
  time_unit?: string | null;
  lead_time_days?: number | null;
  image_url?: string | null;
  images?: GalleryImage[];
  tags?: string[];
  /** Item quality/merchandising tier (item_tier codelist code) — null clears it. */
  tier?: string | null;
  /** Measurements (dimensions[]) + volume pricing (price_tiers[]) + preserved
   *  other keys (pV2-STORE-ITEM-MEASURE-VOLUME-01). */
  attributes?: Record<string, unknown>;
  approval_status?: 'draft' | 'pending' | 'approved';
}

/** pV2-STORE-01 — supplier item editor client. Hits the gated
 *  `/api/store/items` endpoints (org scoped server-side). */
@Injectable({ providedIn: 'root' })
export class StoreItemService {
  private readonly api = inject(ApiService);
  private readonly catalogue = inject(CatalogueService);

  /** Bust the marketplace read cache after any write, so the grid shows the
   *  change on the next fetch (architecture §"writes invalidate"). Without
   *  this, reload returns the URL-memoised stale list until a full refresh. */
  private readonly bust = <T>() => tap<T>(() => this.catalogue.invalidate());

  get(id: string): Observable<StoreItem> {
    return this.api.get<StoreItem>(`/api/store/items/${id}`);
  }

  create(body: StoreItemWrite): Observable<StoreItem> {
    return this.api.post<StoreItem>('/api/store/items', body).pipe(this.bust());
  }

  update(id: string, body: StoreItemWrite): Observable<StoreItem> {
    return this.api.put<StoreItem>(`/api/store/items/${id}`, body).pipe(this.bust());
  }

  /** pV2-STORE-GUIDED-CREATE-01 — partial inline edit: PUT only the changed field(s).
   *  Safe because StoreItemUpdateSchema is `.partial()` and the server updates only the
   *  columns present in the body (dynamic SET) — untouched fields are preserved.
   *  Deliberately does NOT bust the cache: the quick-view edits in place (optimistic), and
   *  busting here makes the open grid resource reload + the dialog flash. The caller refreshes
   *  the grid once, when the quick-view closes (Liam 2026-12-11). */
  patchFields(id: string, fields: Partial<StoreItemWrite>): Observable<StoreItem> {
    return this.api.put<StoreItem>(`/api/store/items/${id}`, fields);
  }

  // pV2-ADMIN-ORG-ITEM-CREATE-01 — platform-admin cross-org item create/edit via
  // the admin-gated org-scoped endpoints (org from the URL, never the session).
  // The owner methods above (session-scoped /api/store/items) stay untouched.
  getForOrg(orgId: string, id: string): Observable<StoreItem> {
    return this.api.get<StoreItem>(`/api/admin/orgs/${orgId}/items/${id}`);
  }
  createForOrg(orgId: string, body: StoreItemWrite): Observable<StoreItem> {
    return this.api.post<StoreItem>(`/api/admin/orgs/${orgId}/items`, body).pipe(this.bust());
  }
  updateForOrg(orgId: string, id: string, body: StoreItemWrite): Observable<StoreItem> {
    return this.api.put<StoreItem>(`/api/admin/orgs/${orgId}/items/${id}`, body).pipe(this.bust());
  }

  /** pV2-BUILDUP-03 — the item's composition (options/components), same shape the
   *  Customize UI consumes. */
  getComponents(itemId: string): Observable<ComponentsResponse> {
    return this.api.get<ComponentsResponse>(`/api/store/items/${itemId}/components`);
  }
  saveComponents(itemId: string, components: ComponentInput[], parent?: { name?: string; description?: string | null; services?: string | null }): Observable<ComponentRow[]> {
    return this.api.post<ComponentRow[]>(`/api/store/items/${itemId}/components`, {
      components, parentName: parent?.name, parentDescription: parent?.description, parentServices: parent?.services,
    });
  }

  /** pV2-STORE-VARIANT-CHILDREN-01 — variants as real child items (type='variant'). */
  getVariants(itemId: string): Observable<VariantRow[]> {
    return this.api.get<VariantRow[]>(`/api/store/items/${itemId}/variants`);
  }
  saveVariants(itemId: string, variants: VariantInput[]): Observable<VariantRow[]> {
    return this.api.post<VariantRow[]>(`/api/store/items/${itemId}/variants`, { variants });
  }
  /** pV2-ADDONS-01 — add-ons as real child items (type='addon') — same shape as variants. */
  getAddons(itemId: string): Observable<VariantRow[]> {
    return this.api.get<VariantRow[]>(`/api/store/items/${itemId}/addons`);
  }
  saveAddons(itemId: string, addons: VariantInput[]): Observable<VariantRow[]> {
    return this.api.post<VariantRow[]>(`/api/store/items/${itemId}/addons`, { addons });
  }
  /** pV2-ADDONS-02 — bundle parts (type='bundle'): the included components of a bundle,
   *  same engine/shape as variants & add-ons — only the child `type` differs. */
  getBundleParts(itemId: string): Observable<VariantRow[]> {
    return this.api.get<VariantRow[]>(`/api/store/items/${itemId}/bundle`);
  }
  saveBundleParts(itemId: string, parts: VariantInput[]): Observable<VariantRow[]> {
    return this.api.post<VariantRow[]>(`/api/store/items/${itemId}/bundle`, { parts });
  }
  /** pV2-STORE-SPACES-01 — bookable spaces (type='space') for venue items — same engine. */
  getSpaces(itemId: string): Observable<VariantRow[]> {
    return this.api.get<VariantRow[]>(`/api/store/items/${itemId}/spaces`);
  }
  saveSpaces(itemId: string, spaces: VariantInput[]): Observable<VariantRow[]> {
    return this.api.post<VariantRow[]>(`/api/store/items/${itemId}/spaces`, { spaces });
  }

  /** Ballpark-admin moderation (pV2-STORE-01) — cross-org read of any item. */
  getForReview(id: string): Observable<StoreItem> {
    return this.api.get<StoreItem>(`/api/admin/items/${id}`);
  }

  /** Public read-only view (pV2-STORE-01) — any active member; approved + active
   *  items only (e.g. an agent viewing a product). */
  getPublic(id: string): Observable<StoreItem> {
    return this.api.get<StoreItem>(`/api/marketplace/items/${id}`);
  }

  /** Approve / reject — moderation (status only; supplier activates later). */
  decide(id: string, decision: 'approve' | 'reject'): Observable<StoreItem> {
    return this.api.put<StoreItem>(`/api/admin/items/${id}/approval`, { decision }).pipe(this.bust());
  }

  /** Owner item management (pV2-STORE-01). */
  setActive(id: string, isActive: boolean): Observable<StoreItem> {
    return this.api.patch<StoreItem>(`/api/store/items/${id}/active`, { is_active: isActive }).pipe(this.bust());
  }
  duplicate(id: string): Observable<StoreItem> {
    return this.api.post<StoreItem>(`/api/store/items/${id}/duplicate`, {}).pipe(this.bust());
  }
  remove(id: string): Observable<void> {
    return this.api.delete<void>(`/api/store/items/${id}`).pipe(this.bust());
  }

  /** Admin cross-org management (platform admin on a supplier's Shop tab) — the
   *  org-scoped mirrors of setActive/duplicate/remove (org from the URL). */
  setActiveForOrg(orgId: string, id: string, isActive: boolean): Observable<StoreItem> {
    return this.api.patch<StoreItem>(`/api/admin/orgs/${orgId}/items/${id}/active`, { is_active: isActive }).pipe(this.bust());
  }
  duplicateForOrg(orgId: string, id: string): Observable<StoreItem> {
    return this.api.post<StoreItem>(`/api/admin/orgs/${orgId}/items/${id}/duplicate`, {}).pipe(this.bust());
  }
  removeForOrg(orgId: string, id: string): Observable<void> {
    return this.api.delete<void>(`/api/admin/orgs/${orgId}/items/${id}`).pipe(this.bust());
  }
}
