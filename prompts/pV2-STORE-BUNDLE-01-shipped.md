# pV2-STORE-BUNDLE-01 — Bundle = fixed-price set (drop "Custom"); add-from-catalogue price copy; no-price card parity

**Shipped (local, rebuild/org-slice):** 2026-12-08 · **Spec kin:** pV2-ADDONS-BUNDLE-REF-01, pV2-STORE-GENERIC-SELLMODES-01

## Why
During the projects QC the Bundle sell-mode's **Fixed Price / Custom** sub-choice kept failing to
cohere. "Custom" (shopper picks how many of each part; we total each part's cost) conflated two
incompatible things — a **curated fixed set** and an **à-la-carte picker** — and the à-la-carte /
mix-and-match case has a 2-factor cost (e.g. £90 per chair *per week* — count × duration) that a
single part `unit` can't carry. Every time one use case was pinned down the other slipped. Decision
(Liam): **remove Custom.** A Bundle is simply a fixed-price set; à-la-carte is served by adding the
individual marketplace items to a project, not by a bundle sub-mode. (A dedicated "build your own
menu" surface remains a possible future feature, parked — not a bundle mode.)

## The change (client-only; no server/DB change)
**`client-v2/.../store/item-edit.component.ts`**
- **Dropped the Fixed Price / Custom sub-row** from the Bundle sell-mode (`sellPrimaries` bundle
  entry now has no `subs`). Picking **Bundle** goes straight to a fixed-price set.
- **`bundleLockDefault` pinned `true`** — bundle parts are always locked and ride along as
  "Included"; the per-part Cost column stays hidden (`showCost` → false for bundle). `showBaseCost`
  returns `true` for every bundle (one fixed price × the parent's unit — e.g. £800/week × 2 = £1,600).
- Removed the now-dead Custom paths: the load-time Fixed/Custom restore block (bundles just default
  to locked; an old "Custom" bundle reopens as Fixed and re-locks its parts on next save), the
  "Custom" quick-view caption branch, and the sub-label lookup (`bundleTypeLabel` → constant
  "Fixed Price"). The generic sub-machinery (`selectSub` lock branch, `subActive`) is left intact
  but unreachable for bundle — to be tidied in a later cleanup, not mid-QC.

**`client-v2/.../store/bundle-part-picker.component.ts`** (from the prior session, shipped here)
- **Add-from-catalogue copies the item's price.** `pickedCost` now falls through variant price →
  item `base_price` → lowest volume tier (`itemFromPrice`). Colour variants are free (price sits on
  the parent), so picking a colour used to copy £0; it now copies the item's real "from" price.

**`client-v2/.../shared/catalogue/item-card.component.ts`**
- **No-price card parity.** A card with no resolvable price now shows a bold **Cost** heading (no
  number) with **"Price on request"** in the unit slot below — the same two-line price block as a
  priced card — so priced and unpriced cards are the same height and line up in the grid. Runs
  through the shared `app-item-card`, so it applies in Marketplace, My Shop, and supplier detail.

## Existing test data
dev2 bundles authored under the old "Custom" path ("Lush Collection", "A la carte") reopen as Fixed
(parts re-lock on next save). Disposable test data — delete / re-author as needed; nothing to migrate.

## Verify
- Client build green (esbuild watch, item-edit chunk ~527 kB).
- QC on localhost :4202 (Liam): Bundle shows no Fixed/Custom choice; parts lock + show "Included";
  one fixed price × parent unit; add-from-catalogue copies the price; no-price cards match height.

## Promote to preview (2026-12-08)
Client-only; no migration. Consolidated under release **v0.12.0** (the 7 Dec generic-sell-modes /
Build / card-UX promote had shipped to preview without a chip bump — this promote re-chips preview to
cover everything since v0.11.1). Push `rebuild/org-slice → origin/preview` (Vercel + Railway
branch-watch).
