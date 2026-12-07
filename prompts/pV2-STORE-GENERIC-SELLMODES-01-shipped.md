# pV2-STORE-GENERIC-SELLMODES-01 — Generic sell-modes: strip category-type coupling + Build mode

**Shipped (local, rebuild/org-slice):** 2026-12-07 · **Spec kin:** pV2-STORE-PACKAGES-01, pV2-BUILDUP-03

## Why
After the customer demo, the decision was to make item authoring **fully generic** — the
"How is this sold?" selector offers every mode on every item, no category-specific logic.
`categories.type` drove the old category coupling (sell-profiles, the `»`/Venue collapse,
Set Build gated on `categoryType()==='setbuild'`). All of that is removed. The *capability*
that mattered — Set Build — comes back as a sell mode any item can pick ("Build"), not a
category behaviour.

## The strip
- **client `item-edit.component.ts`** — removed `categoryType`/`canonicalCategoryType`,
  `sellProfiles`/`sellProfile`, `collapsedKeys`/`collapsedHidden`/`visiblePrimaries` (the `»`
  Venue-hide collapse), `applyCategoryPreset`, and the Set-Build `estimate` tab + child-estimate
  drawer in its category-gated form. The sell-mode selector is a flat generic list.
- **client `category-type.ts`** — `canonicalCategoryType` import dropped from item-edit.
  `localizeHireRent`/`isDollarMarket` kept (currency, not category-type).
- **server `marketplace.js`** — dropped `c.type` from `SELECT_CATEGORIES` and the
  `type: row.type ?? null` mapping in `toCategory`. Nothing reads the column now.
- **dev2 DB (`jwerngwvensmmhwrcgul`)** — `ALTER TABLE categories DROP COLUMN type`
  (was NULL on all 226 rows). **Preview (`efqmhtnsxbbgxcfoyftj`) column left in place** — the
  server no longer reads it, so it's harmless; drop it as a follow-up if desired.

## Build sell mode (re-adds Set Build, generically)
New `SellModeCode` `'build'` (sell-modes.ts: vocabulary + `sellModeSeed` → `Scope` picklist,
no package rows). In item-edit, gated on `soldAs()==='build'` (not category):
- **Scope grid** — the bundle-parts grid relabelled "Project scope"; parts are phases/objects
  (Design, Fabrication, Install…), authored in the picklist grid, locked by default.
- **Per-part estimate** — each scope row opens its own cost build-up (`openChildEstimate` →
  chromeless `app-customize-dialog`); on close the grid's Cost column refreshes.
- **Total = sum of parts** — `estimateTotal()` sums the scope parts for Build (vs the item's own
  component build-up for every other mode). Shown inline on the Listing tab's Cost row with a
  "use the estimate" button that copies it into Ballpark Cost. The item-level component build-up
  button is hidden for Build (it's priced from its parts).
- Selector: `Single · Package · Bundle · Build · Venue · Many Options`.

## Verify
- Client build green (esbuild watch, item-edit chunk ~528 kB).
- `/api/marketplace/categories` reaches auth (401, not 500) and the SELECT runs clean against
  dev2 after the column drop.
- QC on localhost :4202 (Liam): pick **Build** on an item → Project scope grid, add phases,
  cost each in its own estimate, confirm the total sums and copies into Ballpark Cost.

## QC iteration (2026-12-07)
- Removed the verbose Build cost-note line; it falls through to the generic "Set this up on the
  Build tab." (Liam).
- Build/bundle/levels cost cell spans the free grid column when there's no Pricing dropdown, so
  "Ballpark Cost (£)" no longer wraps and the use-estimate button has room (Liam — formatting).

## Marketplace card UX pass (2026-12-07, same promote bundle)
- Item card price label **From → Cost**; unit drops to its OWN line below the price, and always
  shows (falls back to "each" card-locally — the shared `unitLabelFor` still returns '' for each
  so quick-view/estimate stay clean).
- Category chip replaced by the **first 2 lines of the description** (`line-clamp-2`); supplier
  line dropped from the card.
- **"Quick view"** restyled as an eye-icon pill (`.bp-qv-pill`; `.bp-qv-link` kept for the
  estimate line).
- Grid **4-up → 3-up** (`CARD_GRID_DENSE`, steps 2 then 1 on narrow) so cards read larger.
- Quick-view dialog price label **From → Cost** (card + dialog consistent). NB preview rail +
  variant picker still say "From".
- Inbox empty/loading/error messages aligned into the centered working column
  (`max-w-[var(--workspace-max)]`), both supplier and agency sides.

## Promote to preview (2026-12-07)
Required DB change on preview (efqmhtnsxbbgxcfoyftj) — widen `items.type` CHECK to add
`bundle`/`space` (dev2 already has it; preview had only variant/addon/component). Additive, no
data migration; existing items all pass. Columns on items/project_items were already identical to
dev2. No `categories.type` on preview — the strip is what makes the org-slice server compatible.

## Safety net
- `return/consolidated-green-2026-12-07` (pre-Build green) remains a fallback.
- `snapshot/2026-12-07-setbuild` @ 30b52bfa holds the old category-driven Set Build if needed.
