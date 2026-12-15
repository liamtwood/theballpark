# pV2-STORE-UNIT-RETIRE — Retire `size` + `capacity` item units; finish Quick Edit cost model

**Shipped:** 2026-12-15 (dev2 QC-complete — Liam)
**Branch:** `rebuild/org-slice`
**Commit:** `<sha set on commit>` (single client + seed commit)

## What landed

Two related pieces of the owner item-pricing surface.

### 1. `size` + `capacity` units retired ("ill-conceived")
Live `item_unit` is now **4**: `each` / `per_guest` / `platter` / `time`. `size` was a
descriptor, not a pricing basis; `capacity` only ever propped up the venue **Spaces**
sell-mode. No live data used either — on dev2 all 8 `capacity` rows (+ their venue parents:
Battersea Park, Hotel, The O2) were already soft-deleted, and `size` had 0 rows. **No
migration.**

- **variants.util.ts** — dropped the `size`/`capacity` branches from `unitLabelFor` (the
  now-unused `capacity` param neutralised to `_capacity`; 7 call sites untouched).
- **sell-modes.ts** — venue **Spaces** seed now `rowUnit: ''` (was `'capacity'`).
- **item-edit.component.ts** — removed both cost-zone `@case('size')`/`@case('capacity')`,
  the parent `size`/`capacity` `ItemForm` fields + their empty-form/hydrate/save mapping, and
  the `'capacity'` arg on the spaces/packages `addChild`.
- **quick-view-dialog.component.ts** — removed the two `@case`s plus the now-dead
  `dSize`/`dCapacity`/`dAttr`/`patchAttr`/`onSize`/`onCapacity`. `unitLabelFor` calls drop the
  capacity arg.
- **server/src/db/codelists-seed.js** — `item_unit` list, `ITEM_UNIT_CFG`, and the prune
  keep-list all drop `size`/`capacity` (the `NOT IN` prune now deactivates them).
- **dev2 DB** — `reference_codelist_values.is_active=false` set directly for `item_unit`
  `size`/`capacity` (dev2 `public` schema uses `codelist_id`; the seed uses the
  `shared`/`list_name` layout, which covers the promote path).

**KEPT:** the `size` *reference codelist* (Small/Medium/Large) — it feeds the child **Size
dimension** of the `sizes` sell-mode, which is NOT a unit. `sizeOptions()`/`sizesRes` stay.

### 2. Quick Edit cost model (from the prior session, bundled here)
Cost zone collapsed to **Cost + Unit + the unit's one refinement**. Volume and options are
**orthogonal** co-existing zones (a chair with same-price colour options AND a volume
discount), not an exclusive dropdown; pricing mode is emergent, not a selector. Plus the
quick-add 409 fix (`supplier-detail.component.ts`) and variant-chip input sizing
(`item-variant-picker.component.ts`).

## Files touched

| File | Notes |
|---|---|
| client-v2/.../shared/catalogue/variants.util.ts | drop size/capacity label branches |
| client-v2/.../pages/store/sell-modes.ts | Spaces rowUnit → '' |
| client-v2/.../pages/store/item-edit.component.ts | remove size/capacity unit cases + form fields + addChild arg |
| client-v2/.../pages/marketplace/quick-view-dialog.component.ts | remove size/capacity cases + handlers; Quick Edit cost model |
| client-v2/.../shared/catalogue/item-variant-picker.component.ts | chip input `field-sizing: content` |
| client-v2/.../pages/suppliers/supplier-detail.component.ts | quick-add 409 fix |
| server/src/db/codelists-seed.js | item_unit list + ITEM_UNIT_CFG + prune keep-list |

## Acceptance

- `ng build` green (only the pre-existing bundle-budget warning).
- dev2 QC — ✓ Liam confirmed `size`/`capacity` gone from the Unit dropdown (Quick Edit + edit page); Spaces rooms no longer carry a "Max capacity" unit.
- No migration — all capacity data was soft-deleted; `size` unused.

## Follow-ups (not in this ship)

- Category→unit default at create (a "standard hire" category settles the unit so the cost
  row collapses to just Cost); read-only category display in Quick Edit; validate-on-commit.
- Legacy soft-deleted rows still carry `unit='capacity'` — harmless (`unitLabelFor` default
  handles unknown units; rows are soft-deleted).
