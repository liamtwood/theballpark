# pV2-STORE-CAT-DISPLAY-02 — Full-taxonomy My Shop rail (file into unused categories)

**Shipped:** 2026-12-17 (dev2), chip bump at promote. **QC:** pending (Liam, localhost :4202).
**Owner:** CC. Chat authored; discuss → approved (Liam, 2026-12-17) → built.
**Commits:** `<pending — category change not yet committed>`. Builds on pV2-STORE-CAT-DISPLAY-01.

## Problem
The owner's My Shop rail derives its categories from the supplier's OWN items (all three
levels filter `count > 0`). A brand-new / empty shop therefore shows an **empty rail** — and
the quick-add gate ("Select a category first", pV2-STORE-ADD-FROM-RAIL-01) then has nothing to
unlock, trapping the owner. More generally an owner could never file an item under a category
they don't *already* stock, because that category never appears in their rail.

## Decision (Liam, 2026-12-17)
Show the owner the **full active taxonomy** in My Shop so they can drill into and add to any
category — a **"Show more" toggle on every level**, keeping the customer view clean:
- **All three levels (macros, subs, sub-subs)** — default to the categories you STOCK
  (`count > 0`); a **"Show more"** row at the bottom of the current level reveals the rest of
  that level's active taxonomy (toggles to **"Show fewer"**). Count badge only where `> 0`;
  empties are plain and clickable ("here's your shelf; Show more for the rest of the catalogue").
- A level whose stocked view is **empty force-expands** (shows the full set, no toggle) so a
  drilled-into unused branch — or a brand-new shop — is never a blank rail; the quick-add gate
  then always has a category to unlock.
- **Shopfront / shopper** — untouched, stays item-scoped (public browse unaffected).

### Why this shape (rationale)
- *Owner-only, progressive.* The full tree is only ever shown to the owner, and only one
  drill level is on screen at a time, so the volume stays bounded. Shoppers and the public
  Shopfront are never widened.
- *The gate resolves for free.* Drilling into any node (empty or not) sets the rail selection,
  which is exactly what quick-add reads to resolve its category — so the empty-store trap closes
  without a special escape hatch. The old `storeHasCategories` / `canQuickAdd` escape-hatch
  computeds are **retired**.

## Mechanism — SSOT, no risky SQL rewrite
Two authorities, joined in the view layer (no duplicated logic, no transitional duplication):
- **Structure** ← one new read-only endpoint `GET /api/marketplace/categories/tree` → the full
  active taxonomy flat (`id`, `parentId` at every level), NO counts. Node set is identical to
  what `/categories` + `/categories/:id/subcategories` already expose (`deleted_at IS NULL`,
  `status='active'`), so **no new surface** — taxonomy is platform-public, org-agnostic
  reference data. Registered above the `/categories/:id` routes so `tree` isn't read as an `:id`.
  (NB rebuild `categories` has **no `namespace` column** — catalogue is the only tree here — so
  the query doesn't filter one; the legacy junk-namespace guard does not apply.)
- **Counts** ← this supplier's own counts, already loaded: `detail.value().categories` (macros)
  and the org-scoped `supplierSubcategories` feed (`subcats`, sub levels). Overlaid onto the
  tree structure; 0 where the supplier stocks nothing.

Deliberately **did not** widen the item-derived `/suppliers/:id/subcategories` SQL to emit empty
nodes — it walks UP from each item and also carries the catch-all + cover-image logic; forcing a
full-taxonomy union there risked that. A thin tree endpoint + a view-layer join is less code and
lower risk than widening the item-derived query or standing up 2-3 per-drill resources.

## What landed
**Server** (`marketplace.js`) — `GET /categories/tree` (flat active taxonomy, no counts).
**Client:**
- `catalogue.types.ts` — `CategoryTreeNode` (structure-only shape).
- `catalogue.service.ts` — `categoryTree()` (cached + rev-busted).
- `supplier-detail.component.ts` — `tree` resource (owner-only, folds `rev`); per-level expand
  state (`expandedKeys` set keyed by 'ROOT'/node id, `currentLevelKey`, `toggleLevelExpanded`,
  `railMoreLabel`); `fullRowsFor` (full taxonomy × own counts at a level) + `levelRows`
  (collapse to stocked unless expanded or the stocked view is empty) + `toStripRow` /
  `ownedSubCount` helpers; the three rail computeds branch owner vs shopper; removed
  `storeHasCategories` / `canQuickAdd`.
- `category-strip.component.ts` (shared, dumb) — count badge hidden when `count === 0` (drilldown
  mode; harmless on the always-`>0` browse rails); `moreLabel` input + `moreToggled` output render
  a "Show more / Show fewer" row at the bottom of whichever drill level is active (null ⇒ no row,
  so shopper surfaces are unchanged).

## API audit (Rule 10) — endpoint added
`GET /api/marketplace/categories/tree` — ✓ Method (GET, read) · ✓ Input (none) · ✓ AuthZ
(global authenticate; same openness as `/categories` — public reference data, no org scope) ·
✓ Status (200) · ✓ Info disclosure (active taxonomy names only; no org/item data) ·
N/A Idempotency · ✓ Perf (single indexed scan of `categories`; cached client-side).

## Verified (build)
Client ng-serve watcher recompiled clean (no TS errors); API nodemon reloaded clean, `/categories/tree`
resolves (401 unauth — route not shadowed by `/categories/:id`). Visual QC: Liam, localhost :4202.

## QC notes
- (pending)
