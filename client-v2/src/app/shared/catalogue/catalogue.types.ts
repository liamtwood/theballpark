/** pV2-MARKET-00/06a — catalogue domain types (the engine's shared
 *  contract). Mirrors the server's marketplace.js projections. */
import { GalleryImage } from '../../core/media/media.types';
import { SocialLinks } from '../social-links';

/** One top-level catalogue category as the rail + curation table see it. */
export interface CategoryInfo {
  id: string;
  name: string;
  tagline: string | null;
  iconName: string | null;
  /** categories.type — hire | buy | service | internal | venue (null/absent on unset nodes).
   *  Drives category-aware editor presets (e.g. Venue → the Venue sell-mode). */
  type?: string | null;
  isActive: boolean;
  sortOrder: number | null;
  /** Live count of active items in the category. */
  count: number;
}

/** A node in the FULL active catalogue taxonomy (flat, parentId at every level), as
 *  served by GET /api/marketplace/categories/tree. No counts — it carries STRUCTURE
 *  only; the owner's My Shop rail overlays this supplier's own counts. */
export interface CategoryTreeNode {
  id: string;
  name: string;
  parentId: string | null;
  tagline: string | null;
  iconName: string | null;
  sortOrder: number | null;
}

/** PATCH /api/marketplace/categories/:id body (platform admins). */
export interface CategoryUpdate {
  name?: string;
  tagline?: string;
  isActive?: boolean;
  sortOrder?: number;
}

/** One marketplace item as the browse grid sees it (pV2-06a). */
export interface CatalogueItem {
  id: string;
  /** Immutable Ballpark ID (BPIN, e.g. "BP219NZ6EM") — shown in the quick-view
   *  details drill and used as the item's URL id (pV2-BPIN-01). */
  bpin?: string | null;
  name: string;
  /** For a CHILD shown in the quick-view — the parent item's name, so the title reads
   *  "Dinner Drinks (200) — Gold" (pV2-ADDONS, Liam 2026-11-27). Null for top-level. */
  parentName?: string | null;
  description: string | null;
  /** "Included Services" — what the install covers (install_description). */
  installDescription: string | null;
  /** Optional-services install fee + basis (pV2, Liam 2026-11-30) — drives the live install
   *  ROW in the configure cart. `installUnit='percentage'` → installCost is a % of the parent
   *  subtotal; else a fixed fee (per order / per unit). Null when the item has no install price. */
  installCost?: number | null;
  installUnit?: string | null;
  basePrice: number | null;
  unit: string | null;
  /** Unit-driven size — platter "serves N" pack size (null/absent for other units). */
  serves?: number | null;
  /** Unit-driven granularity — the time_unit code (hour/day/week/…) when unit =
   *  'time', so the price line reads "/ week" (null/absent for other units). */
  timeUnit?: string | null;
  coverUrl: string | null;
  /** All gallery image URLs in display order (cover first) — powers the Quick
   *  View carousel. Optional: only the marketplace list projection carries it;
   *  consumers fall back to [coverUrl]. */
  images?: string[];
  /** pV2-STORE-ATTRIBUTE-GROUPS-01 — the item's grouped attributes (groups +
   *  price_tiers + options), for the quick-view spec cards. Optional: only the
   *  marketplace list projection carries it. */
  attributes?: Record<string, unknown> | null;
  /** pV2 child-item unification — the item's child rows (real items), ONE typed list:
   *  variant / addon / component are identical rows distinguished by `type`. Display
   *  surfaces filter by type (variantMatrixFor / childrenOfType). Preferred over the
   *  legacy attributes.packages JSON by the picker/card. */
  children?: unknown[];
  categoryId: string;
  supplierId: string;
  supplierName: string;
  /** Supplier's city — the item card's pin row (pV2-CARDS-01, image 2). */
  supplierCity: string | null;
  /** pV2-STORE-HIRE-UNIT-01 — the supplier's standard hire window (days), from
   *  supplier_directory. Drives the subtitle on standard-hire items (unit = time,
   *  time_unit = 'standard'). Either/both nullable. */
  supplierHireMinDays?: number | null;
  supplierHireMaxDays?: number | null;
  /** Supplier's logo (supplier_directory.logo_url) — the Quick View header badge.
   *  Optional: only the marketplace list projection carries it. */
  supplierLogoUrl?: string | null;
  /** The item's category name — one home node at any depth (0015); this is the
   *  card's tag chip. (`subcategory*` are legacy-optional — the axis was dropped;
   *  the server no longer sends them, consumers fall back to categoryName.) */
  categoryName: string | null;
  /** Top-level (root) category — drives grid grouping + derived supplier categories. */
  topCategoryId?: string | null;
  topCategoryName?: string | null;
  topCategoryIcon?: string | null;
  topCategorySort?: number | null;
  subcategoryId?: string | null;
  subcategoryName?: string | null;
  /** Server-derived ownership flag (MARKETPLACE.md model) — unlocks
   *  edit/delete affordances in later arcs. Never computed client-side. */
  ownedByActiveOrg: boolean;
  /** pV2-STORE-01 — moderation surfacing: the approval_status code (status pill).
   *  `status` = new/active/retired (visibility); isActive = status==='active'. */
  approvalStatus: string;
  status?: string;
  isActive: boolean;
}

/** The shared paginated list envelope — stable contract regardless of
 *  future UX (Show more today, virtual scroll someday). */
export interface Paginated<T> {
  items: T[];
  total: number;
  hasMore: boolean;
}

/** Items list query (URL-is-state — see MarketplaceStore). */
export interface ItemsQuery {
  cat?: string | null;
  sub?: string | null;
  q?: string | null;
  priceMin?: number | null;
  priceMax?: number | null;
  tier?: ItemTier | null;
  supplier?: string | null;
  /** Owner store filters (pV2-STORE-01) — server honours these only when the
   *  caller owns `supplier`. status = approval_status; active = publish state. */
  status?: string | null;
  active?: string | null;
  /** pV2-ITEM-BULK-ACTIONS-01 — tri-state "has a photo?" filter (owner/admin only):
   *  'with' = items with ≥1 image; 'without' = imageless (the Refresh Images backfill). */
  image?: 'with' | 'without' | null;
  /** Shopfront (public brand page): forces the PUBLIC item set — approved +
   *  active — for every viewer, overriding owner/admin scope so a supplier or
   *  ballpark admin previewing the Shopfront sees exactly what a customer sees. */
  scope?: 'public' | null;
  /** Free-text tag filter (items.tags) — e.g. the shopfront "What's Hot" menu. */
  tag?: string | null;
  /** pV2-STORE-VARIANT-CHILDREN-01 — drill into a parent's variant children: when set
   *  (parent item id or bpin), the grid returns that parent's child items as cards
   *  instead of the normal parent-only browse. */
  parent?: string | null;
  offset?: number;
}

/** pV2-06c — the filter dimensions with real data behind them
 *  (items.attributes is empty; category-specific dimensions deferred). */
export type ItemTier = 'basic' | 'mid' | 'premium';

export function asTier(v: string | null): ItemTier | null {
  return v === 'basic' || v === 'mid' || v === 'premium' ? v : null;
}

/** One supplier as the filter dropdown sees it. */
export interface SupplierOption {
  id: string;
  name: string;
  count: number;
}

/** One supplier as the suppliers-mode grid sees it (pV2-06d). */
export interface CatalogueSupplier {
  id: string;
  /** Human URL slug (e.g. "sk-projections") — the supplier's URL id (pV2-BPIN-01). */
  handle?: string | null;
  name: string;
  city: string | null;
  description: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  /** How the card renders the art: 'cover' (zoom/fill, default) or 'contain'
   *  (logo — or cover — shown whole on a white ground). From orgs.image_display. */
  imageDisplay: string | null;
  count: number;
  /** Derived top-level categories this supplier stocks (sorted by category sort_order).
   *  Drives the suppliers-view grouping — a supplier shows under each (pV2-MKT-CATGROUP-01). */
  topCategories?: { id: string; name: string; icon: string | null; sort: number | null }[];
}

/** One storefront subcat card (pV2-CARDS-01 QC #5, image 7): a
 *  subcategory the supplier has live items in; cover = first item image.
 *  parentId drills the Store tab to cat+sub in one navigation. */
export interface SupplierSubcategory {
  id: string;
  name: string;
  parentId: string | null;
  /** The node's tagline (customer-facing) — shown above the in-place item grid. */
  tagline: string | null;
  /** Catalog sort order (from the taxonomy manager) — drives display order. */
  sortOrder: number | null;
  /** True = the per-category catch-all card (items with no subcat) —
   *  carries the CATEGORY's id/name; drills cat-only. */
  isCatchAll: boolean;
  count: number;
  coverUrl: string | null;
}

/** The storefront projection (GET /suppliers/:id) — marketplace-public
 *  fields only; items come from /items?supplier=. */
export interface SupplierDetail {
  id: string;
  /** Human URL slug (e.g. "sk-projections") — the supplier's URL id (pV2-BPIN-01). */
  handle?: string | null;
  name: string;
  city: string | null;
  country: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  /** pV2-SOCIAL-LINKS-01 — public social presence (jsonb map keyed by platform). */
  socialLinks?: SocialLinks;
  description: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  /** Portfolio gallery (pV2-MEDIA-01e) — rendered read-only on the storefront. */
  images: GalleryImage[];
  categories: { id: string; name: string; count: number }[];
  /** How many "What's Hot" items this store has in scope (pV2-STORE-WHATS-HOT-01)
   *  — drives the shopfront's What's Hot menu link + default landing. */
  hotCount?: number;
}

/** The org's favourite ids (org-scoped, server-derived). */
export interface FavouriteIds {
  items: string[];
  suppliers: string[];
}

/** Middle-region entity mode (?mode=) — items (default) or suppliers. */
export type BrowseMode = 'items' | 'suppliers';

export function asBrowseMode(v: string | null): BrowseMode {
  return v === 'suppliers' ? 'suppliers' : 'items';
}

/** Price brackets for the filter (data: £5–£14k, median £500). The KEY is
 *  what lives in ?price= — labels can change without breaking URLs. */
export const PRICE_BRACKETS: readonly { key: string; label: string; min?: number; max?: number }[] = [
  { key: 'lt100', label: 'Under £100', max: 100 },
  { key: '100-500', label: '£100 – £500', min: 100, max: 500 },
  { key: '500-2000', label: '£500 – £2,000', min: 500, max: 2000 },
  { key: 'gt2000', label: 'Over £2,000', min: 2000 },
];

export function bracketFor(key: string | null): (typeof PRICE_BRACKETS)[number] | null {
  return PRICE_BRACKETS.find((b) => b.key === key) ?? null;
}

/** Middle-region presentation. */
export type ViewMode = 'card' | 'list' | 'table';

/** Right-rail mode, DERIVED from selection ('quote' joins in 06f). */
export type RailMode = 'empty' | 'category' | 'item' | 'quote';

/** Size a remote image URL for its surface (pure — unit tested).
 *  Unsplash-style URLs carry ?w=1080; cards need ~480, list thumbs ~160.
 *  Non-parameterised URLs pass through untouched (v2.16d — Liam's "All
 *  is a disaster": 48 × 1080px sources for 340px cards). */
export function sizedImage(url: string | null, width: number): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.searchParams.has('w')) {
      u.searchParams.set('w', String(width));
      return u.toString();
    }
    return url;
  } catch (err) {
    // DB-sourced URLs only — a parse failure means truncated/garbage data;
    // surface it rather than silently passing through (closing audit).
    console.warn('[sizedImage] URL parse failed:', url, err);
    return url;
  }
}

/** Parse an untrusted ?view= param (pure — unit tested). */
export function asViewMode(v: string | null): ViewMode {
  return v === 'list' || v === 'table' ? v : 'card';
}

/** The catalogue card-grid column classes — ONE definition shared by the item
 *  grid (catalogue-grid) and the supplier grid so both render the same card
 *  size. Loose = full-width surfaces (fluid auto-fill); dense = the constrained
 *  project Marketplace column (3-up stretch, so cards read larger), with
 *  a graceful step down on a narrow viewport (Liam 2026-10-29, 3-up 2026-12-07). */
export const CARD_GRID_LOOSE = 'grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))]';
export const CARD_GRID_DENSE = 'grid-cols-3 max-[768px]:grid-cols-2 max-[520px]:grid-cols-1';
