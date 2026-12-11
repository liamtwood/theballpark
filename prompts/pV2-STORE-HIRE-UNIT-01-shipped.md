# pV2-STORE-HIRE-UNIT-01 — Standard hire period (flat rental pricing) — SHIPPED

**Type:** feature · store/catalogue + org profile · preview release **v0.14.3** (build v2.1316)
**Shipped:** 2026-12-10 · dev2 (`rebuild/org-slice`), promoted to preview.

## Problem
Rental vendors don't price per day/week — the quoted price covers a **standard hire
window** that varies by supplier (Yahire ~5 days, Juno 1–3 days). The model priced
`time` items as `rate × periods` (per day/week), so a 5-day event multiplied a hire
that was already a 5-day price → overcharge. (Liam: "i foolishly did pricing be day or week".)

## Model (as built)
Not a new item unit — a new **`time_unit` value `standard`** ("Standard hire"). An item
with `unit = time` / `time_unit = 'standard'` is priced **flat** (the hire IS the price):
no `× periods`, no weeks stepper. The hire **window** is a supplier-level fact, shown as
the item's subtitle.

- **Decision log:** considered (a) new `hire` unit, (b) overload `timeUnit`; chose (b) —
  reuses the `time` plumbing, one codelist value, no enum/unit change (Liam: "just another
  unit … specify = standard"). Window stored as **min/max days** (not free text) so Juno's
  "1–3 days" range is representable and it stays numeric. Duration is **informational**
  (price-is-a-guide) — longer hires are negotiated, not multiplied. Deposit rules considered
  for the same section but **deferred** (they belong engagement-scoped, like `terms_pdf_url`).

## Changes
**DB — migration `0072_org_standard_hire_period.sql`** (applied dev2 + preview; idempotent):
- `orgs.standard_hire_min_days` / `standard_hire_max_days` (int, nullable).
- Appended both to the owner-run `supplier_directory` view (re-asserted `security_barrier`
  + revoke/grant, per 0070's pattern) — the cross-org public read.
- `time_unit` codelist += `standard` ("Standard hire", sort 6).

**Server**
- `org-profile.util.js`: SELECT + `toProfile` (`standardHireMinDays/MaxDays`) + `buildOrgUpdate`.
- `organisation.schema.js`: `standardHireMinDays/MaxDays` = `coerce.number().int().min(0).max(365).nullable().optional()`.
- `marketplace.js` (`/api/marketplace/items` grid — feeds marketplace, My Shop AND the
  supplier-profile page via the shared store): SELECT `o.standard_hire_{min,max}_days` +
  mapped to `supplierHireMinDays/MaxDays` on the item DTO.

**Client**
- `variants.util.ts`: `hirePeriodLabel(min,max)` deriver — "For 5 days" / "1 to 3 days" /
  "Up to 5 days" / "5 days" / ''; `unitLabelFor('time','standard')` returns '' (no "per standard").
- `catalogue.types.ts` + `organisation.service.ts`: new fields on `CatalogueItem` / `OrgProfile`.
- `profile-edit.service.ts` + `profile.component.ts`: "Standard hire period" [min] to [max]
  days in the **Terms & Conditions** card (save-on-blur, `saveSection('hire')`). NB inputs are
  `type="number"` so the save coerces via `String()` before `.trim()` (number-binding trap).
- `item-card.component.ts`: standard-hire subtitle = window; fallback **"per hire"** (never "each").
- `quick-view-dialog.component.ts`: `isStandardHire` excludes standard from `isTimeItem` →
  no duration stepper (flat); price suffix + picker row read the window.
- `addon-multipicker.component.ts`: `parentHireLabel` input; `qtyUnit('standard')` → ''
  (no "Standards"); parent row shows window or "hire"/"hires"; `.qtyunit` cell widened + nowrap.
- `item-edit.component.ts`: `CATEGORY_UNIT['hire']` default `week` → `standard`.

## How it works for a supplier
Profile → Terms & Conditions → Standard hire period: enter min/max days. Any item set to
`time` / **Standard hire** then shows the window ("1 to 3 days") on its card and quick-view,
read cross-org from `supplier_directory`. Blank window → "per hire".

## Verified
- Clean compile (client + server). Migration live on dev2 + preview.
- dev2: Juno Hire min 1 / max 5 → saved → `supplier_directory` → card "Cost £985 · 1 to 3 days".
  (Liam QC'd card, quick-view, edit inputs.)

## Iteration — 2026-12-10 (on branch, rides next promote)
- **Time → Standard hire default.** Picking `unit = Time` now auto-fills the Time unit to
  `standard` when the granularity is empty (`onUnitChange` in item-edit.component.ts),
  covering manual Time selection outside a hire category. Only fills when empty, so a
  supplier's explicit Day/Week choice stands and switching away-and-back doesn't clobber it.
  Committed to `rebuild/org-slice`; not separately promoted — folds into the next preview
  release (v0.14.4).

## Deferred / follow-ups
- Standard **deposit** rule (engagement-scoped, seeds SOW) — not built; add when the SOW consumes it.
- Supplier-only gate on the hire fields (cosmetic — non-suppliers leave blank).
- Server `line-pricing` SSOT hardening: standard-hire lines are flat because the client keeps
  `periods = 1` (no duration control); defensively force periods=1 for `standard` if ever needed.
