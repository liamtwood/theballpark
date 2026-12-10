# pV2-STORE-ADD-FROM-RAIL-01 — Store editor & catalogue polish: in-place package edit, Serves label, card child-cover fallback, Add-product category prefill

**Shipped (preview):** 2026-12-10 · **Release:** v0.14.1 / build v2.1314 · **Spec kin:** pV2-STORE-SELLMODE-UX-01, pV2-STORE-PACKAGES-01, pV2-CARDS-01

A run of store/catalogue UX polish, QC'd on localhost (:4202) by Liam. Client-only except one point the server already satisfied (no server/DB change). QC item id: BP1F96ME4K (card cover fallback).

## Changes

**`store/item-children-editor.component.ts`** (the ONE shared child grid)
- **`drawerOnly` input.** New mode that renders *only* the body-appended edit drawer — no inline grid/chips. Lets a host open the same per-row editor in place by binding `drawerOpen`, without a second copy of the grid. The master grid is wrapped in `@if (!drawerOnly())`; the drawer condition becomes `@if (isGrid() || drawerOnly())`.
- **`Serves` label.** The per-package drawer field "Serves (guests per unit)" (unit = package/platter) is now simply "Serves".

**`store/item-edit.component.ts`**
- **Listing option pill → edit drawer in place.** Clicking an option pill (e.g. Bronze) on the Listing selects that package and opens its edit drawer *without leaving the Listing*. A `drawerOnly` children-editor instance is mounted on the Listing beside the pills, bound to the same `packageDrawerOpen` + rows/handlers; since the tabs are mutually exclusive in the DOM, only one drawer ever exists (no duplicates). `openPackageEditor` no longer switches tabs.
- **Shared image template.** `#packageImagesTpl` moved up to the shared tab-parent scope so BOTH the Options-tab editor and the Listing drawer-only editor can project the per-package gallery.
- **Add-product category prefill.** New `constructor`: on a NEW item (no `:id`), reads `?category=<node id>` (any depth) and calls `initCascadeFromLeaf` to resolve the ancestor path → top Category + cascade. The existing category-type effect then seeds unit/sell-mode to match, exactly as a manual pick would. No param ⇒ blank form as before.

**`suppliers/supplier-detail.component.ts`** (My Shop)
- **"Add product" carries the rail's category.** New `newProductParams` computed emits `{ category: <deepest selected node> }` (`subSubcategoryId ?? subcategoryId ?? categoryId` off the `MarketplaceStore`). The button is now `[routerLink]="['/store/items/new']" [queryParams]="newProductParams()"`.

**`shared/catalogue/item-card.component.ts`** (shared marketplace card)
- **Child-cover fallback.** New `resolvedCover` computed: the item's own `coverUrl`, else the first child that carries an image (its hero, else its first). Used by both the `@if` and `cardSrc()`. A parent with no photo but variants/packages that do now shows a real picture instead of the "Image coming soon" placeholder. The marketplace feed already ships each child's `images` in the `children` JSON ([marketplace.js:600]) — no server change needed.

## Not done / follow-ups
- Rename the "Many Options" pill now that "Options" exists (open with Liam).
- Whether to surface an escape affordance for a saved Venue item locked to Venue-only pills.

## Version history (hard gate)
`environment.staging.ts` → chip "Preview v0.14.1"; `changelog.json` preview[0] = v0.14.1 "Store editor & catalogue polish" / build v2.1314. Build number estimated one commit after v2.1313 — correct if the counter differs.

## Promote
Client-only; no migration. Push `rebuild/org-slice` (backup) + `rebuild/org-slice:preview` (Vercel + Railway branch-watch) when Liam gives the word.
