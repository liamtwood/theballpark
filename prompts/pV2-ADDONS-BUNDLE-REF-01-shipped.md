# pV2-ADDONS-BUNDLE-REF-01 — Reference a catalogue item as a bundle part (step 1)

**Shipped:** 2026-11-28 · branch `rebuild/org-slice` · dev (:4202 app / :3002 API)

## What this is

Bundle authoring, **step 1 of 2**. A supplier building a Bundle item (sell-mode `bundle`,
pV2 sell-modes) can now add a **part by referencing one of their own catalogue items (+ a
specific variant)** instead of hand-typing it. The part lands in the Add-Ons grid seeded from
the source (name / cost / unit / image), carrying a back-link to the source so step 2 can build
on it. Qty is set as you add; lock + reprice happen in the grid as before.

Primary use case (Liam): *"add several items already in the marketplace — armchair, loveseat,
couch — say how many of each, lock them, rent as a bundle."* Tested by building **Lush
Collection – Amber**: add the Amber armchair / sofa / loveseat, set qty.

## The model (locked in discussion 2026-11-28)

A bundle is **a kit of referenced catalogue items**, not re-typed copies. Each part is an
Add-Ons child row (`type='addon'`) that keeps a back-link to the item it was curated from:

- `source_item_id` — the catalogue item.
- `variant_id` — the specific variant picked (optional; null = base item).

Name/cost/unit/image are a **snapshot** taken at add-time (the part reprices independently —
often to £0 = Included, since the bundle price sits on the parent). The back-links are stored
in the child's `attributes` JSONB — **no migration**.

### Why snapshot + back-link (not a live reference)
A part reprices per bundle (usually to £0), so a live price link would fight that. The
back-link is kept purely so **step 2 (the colour cascade)** can resolve each part's matching
variant, and for price provenance. Single-parent ownership (classification philosophy) means a
part can't *be* the source item — it's a distinct child that points at it.

## Files

**Server**
- `server/src/routes/store-items.js` — `ChildRowSchema` gains `sourceItemId` + `variantId` (uuid, nullish).
- `server/src/services/item.service.js` — `saveChildren` merges `source_item_id` / `variant_id` into the child `attributes` (the read SELECTs already return `attributes`).

**Client**
- `client-v2/src/app/pages/store/bundle-part-picker.component.ts` (NEW) — the "Add part from
  catalogue" drawer: search your items → pick → choose variant (if any) → qty → Add. Reuses
  `app-drawer`; lists via `catalogue.items({ supplier })`, variants via `store.getVariants`.
  Stays open after an Add so a kit is built in one sitting. Emits `BundlePartPick`.
- `client-v2/src/app/pages/store/item-children-editor.component.ts` — `ChildRow` += `sourceItemId?` / `variantId?`.
- `client-v2/src/app/core/store/store-item.service.ts` — `VariantInput` += `sourceItemId?`/`variantId?`; `VariantRow.attributes` += `source_item_id?`/`variant_id?`.
- `client-v2/src/app/pages/store/item-edit.component.ts` — "+ Add from catalogue" button in the
  Add-Ons block + `<app-bundle-part-picker>`; `partPickerOpen`, `bundleOrgId`, `onPickPart()`
  seed handler; `childPayload`/`childToPackageRow` carry the refs round-trip.

## Round-trip
`ChildRow {sourceItemId,variantId}` → `childPayload` → `VariantInput` → `saveChildren`
(attributes `source_item_id`/`variant_id`) → read → `childToPackageRow` reads them back.

## Scope / decisions
- Picker lists the **bundle's own org** items (`bundleOrgId`: admin edit route → loaded item →
  active org). You bundle your own kit.
- v1 picks the **base item or a fixed variant** in the dialog. No per-row variant control in the grid.
- The bundle item itself is excluded from the list; top-level items only (no child rows).

## Follow-on — bundle parts auto-include in the item cart (2026-11-28)

A Bundle's parts come WITH it, so opening the bundle's quick-view now **auto-adds every part to
the item cart at its authored qty**, instead of leaving them as empty optional picks. **Locked**
parts can't be changed or removed (qty shown fixed + a lock icon); unlocked parts keep the
stepper + remove. Adding the bundle to a project then carries parent + all parts.

- `addon-multipicker.component.ts` — new `autoInclude` input. The `added` cart seeds: saved set
  (editing in-project) → else all `addons()` at `attributes.qty` + `lock` (bundle) → else empty
  (normal item, pick from dropdown). `setQty`/`removeAt` no-op on locked rows; the row template
  shows a fixed qty + lock icon for locked parts. `AddedAddon` += `lock?`.
- `variants.util.ts` — `VariantChild.attributes` += `qty`/`lock` (the server already projects the
  children's full `attributes`, marketplace.js children subquery).
- `quick-view-dialog.component.ts` — `isBundle` (from `packages_meta.soldAs === 'bundle'`) drives
  `[autoInclude]`.

**Known follow-up:** re-editing an in-project bundle seeds from the saved line set, which doesn't
carry `lock`, so locked parts show as removable on re-edit. Preserve by matching saved extras back
to `addonChildren()` lock — deferred.

## QC iterations
- 2026-11-28 — `app-drawer` suppresses its footer unless `[hasFooter]="true"`, so the "Add part"
  button didn't render. Fixed in `bundle-part-picker.component.ts`.
- 2026-11-28 — **auto-include didn't fire:** the save wrote `packages_meta` (which holds `soldAs`)
  ONLY when ≥1 named package row existed (`item-edit.component.ts` ~1623). A BUNDLE has no package
  rows (its parts are add-ons), so `soldAs:'bundle'` was dropped every save → `isBundle()` false →
  no auto-include, and the item reopened as 'single'. Fixed: persist `packages_meta` alone whenever
  `packagesMeta().soldAs` is set. Backfilled the existing "Lush Collection" item
  (`609e9f39-…`) via SQL on dev (jwerngwvensmmhwrcgul) so it didn't need re-authoring.
- 2026-11-28 — **QC passed:** referenced Lush armchair/loveseat Amber variants into a bundle,
  qty 4/2/1, locked, costs seeded from the variants.

## Deferred — step 2 (the colour cascade, designed next)
Turn *"Lush Collection – Amber / Sage / …"* (a bundle per colour) into **one "Lush Collection"
bundle with a Colour variant** — pick Amber → every **follows**-mode part resolves to its Amber
variant + cost; **fixed** parts (e.g. an Oval table with no Colour) keep their pinned choice.
Resolution runs at quote / add-to-project time. Needs: a per-part follow-vs-fixed flag, the
bundle's own dimension, variant resolution + per-variant cost, and missing-variant validation.
To be designed before build (touches quote-time pricing). See [[project_item_child_grid_editor]].
