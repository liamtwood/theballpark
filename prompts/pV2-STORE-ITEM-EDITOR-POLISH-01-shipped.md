# pV2-STORE-ITEM-EDITOR-POLISH-01 — Item editor: bundle cost column, add-part UX, shared-grid trash, child icons, uniform width

**Shipped (preview):** 2026-12-08 · **Release:** v0.12.1 / build v2.1308 · **Spec kin:** pV2-STORE-BUNDLE-01, pV2-ADDONS-BUNDLE-REF-01, pV2-STORE-GENERIC-SELLMODES-01

A run of store item-editor polish, QC'd on localhost (:4202) by Liam, client-only (no server/DB change).

## Changes

**`store/item-edit.component.ts`**
- **Bundle per-part Cost column restored.** The grid's `showCost` for bundle parts was keyed on the old unlocked/Custom state (`!bundleLockDefault()`), so pinning autolock `true` silently hid it. Now `soldAs() === 'bundle' || soldAs() === 'build'` — bundle keeps its autolock (qty fixed, parts "Included") *and* shows an editable per-part Cost. The single fixed-price Cost field is unchanged.
- **Extras in the bordered panel.** The Extras (add-ons) editor was the only child type not wrapped in the `.bp-qv-spec` bordered, icon-labelled panel — now it is, consistent with Bundle Parts / Spaces / Packages.
- **Per-type section icons** (was a generic `layers` everywhere): Bundle `shopping-bag`, Build `wrench`, Many Options (tier) `medal`, Spaces `map-pin`, Packages `package`, Extras `shopping-cart`. (`shopping-cart-plus` isn't in this Lucide version — `shopping-cart` used.)
- **Uniform tab width.** Every editor tab now uses one column width (`max-w-4xl`); dropped the per-tab `wideWorkColumn` split so the tab row no longer shifts when switching tabs.
- **Static-width price fields.** The Cost row (fixed-price Bundle + Single / Many Options / Build) moved from a stretchy `lg:grid-cols-4` to a wrapping flex of fixed-width fields (`w-44`, `w-52` for the longer capacity label), so inputs don't sprawl on the wider column.

**`store/item-children-editor.component.ts`** (the ONE shared grid — Bundle, Extras, Build)
- **Inline Trash column.** A red-on-hover trash button at the end of each grid row removes it without opening the drawer; the drawer's "Remove this…" stays as a secondary path. Added to `gridCols()` + styles.

**`store/bundle-part-picker.component.ts`** (Add part from catalogue)
- **"Cost (each)" field** beside Quantity — the resolved per-unit price (variant's own price → item base → lowest tier), live-updating with the chosen variant; replaces the subtle muted header price.
- **Auto-first-variant** via `linkedSignal` off the loaded variants: picking an item with variants pre-selects the first, so the cost fills and Add is ready without a manual pick; a manual choice sticks, re-resolves to the first on the next item. `variants()` gated on the resource's loading state so switching items never flashes the previous list.

**`app.config.ts`** — registered `Medal` (tier icon) in `LucideAngularModule.pick()`.

## Not done / follow-ups
- **Variants "one table" question (open with Liam):** Variants are a *dimension matrix* editor (`item-variants-editor`, Colour × Size → combos) in a dialog, not the flat shared grid — folding them in would drop the auto-combo model. Left as-is pending Liam's call (option A: keep matrix + add inline trash there; option B: flat rows, lose combos).
- **Colour → `palette` icon:** Colour isn't its own `.bp-qv-spec` section (it's a variant dimension); awaiting Liam's pick of where the palette icon lands (dimension label vs grid "Col" header).

## Version history (hard gate)
`environment.staging.ts` → release v0.12.1 / build v2.1308 / chip "Preview v0.12.1"; `changelog.json` preview[0] = v0.12.1 "Item editor polish". Build number is an estimate (one commit after v2.1307) — correct if the counter differs.

## Promote
Client-only; no migration. Push `rebuild/org-slice` (backup) + `rebuild/org-slice:preview` (Vercel + Railway branch-watch).
