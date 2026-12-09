# pV2-STORE-QTY-TIME-01 — Qty / Time split ("How many" × "How long")

**Status:** built on dev2, awaiting Liam QC on :4202. Not committed.
**Date:** 2026-12-09

## Problem

A `time` line (Food Truck, Disco Ball) conflated two different numbers into the single
`project_items.quantity`:

- **HOW MANY** of the item (count) — drives volume-pricing tiers.
- **HOW LONG** it runs (duration / periods — weeks, days…).

With one field you could not have "2 food trucks for 3 weeks": the estimate showed `× 1`
in QTY and put the duration in the TIME cell, and volume pricing (which keys off count)
had nothing clean to read. Liam: *"really it should say How many, How long"* and *"for
food truck we should ask qty like we do for chair"*.

## Locked design

Add ONE column `project_items.periods numeric` (nullable, `null ⇒ 1`, only set for `time`).

| field | meaning | drives |
|-------|---------|--------|
| `quantity` | HOW MANY (count) | volume tier (`tierUnitPrice`) |
| `periods`  | HOW LONG (duration) | time lines only; `1` for everything else |

**Formula (SSOT):** `lineTotal = rate × quantity × periods` (periods = 1 for non-time).
**Install is a one-time SETUP** — charged on ONE period's base (`rate × quantity`), NOT
scaled by periods: `per_order` flat, `percentage` of one-period base, else `ic × quantity`.

Only `time` collects two numbers; every other unit collects quantity only. `size` parked.

## Changes

### Data model
- `server/db/rebuild/0071_project_items_periods.sql` — add column + comment + one-time
  migration: existing time lines' `quantity → periods`, then `quantity = 1`. **Applied to
  dev2** (21 time lines split, verified).

### Pricing SSOT (parity proven)
- `server/src/services/line-pricing.js` — `lineTotal`: `base = unit × qty` (one period /
  tier / install basis); `rental = base × periods`; install added on `base`, not `rental`.
- `server/src/services/line-total.util.js` — SQL mirror `lineTotalSql`:
  `rate × pi.quantity × COALESCE(pi.periods,1)`; install basis unchanged.
- `server/src/services/line-pricing.golden.test.js` — +10 periods cases. **36/36 pass.**
- `server/src/services/line-pricing.d.ts` — `periods?: number | null`.

### Server wiring
- `project-line.service.js` (ACTIVE path): `RESOLVED_COLS` exposes `pi0.periods`;
  `toQuoteLine` maps it; `defaultPeriods(unit, project)` (time ⇒ `duration_days`);
  clone/add/update/`setLineExtras` thread `periods`.
- `projects.service.js` (legacy mapper) — additive `periods` SELECT/map/insert.
- `routes/projects-v2.js` — POST + PUT-extras pass `periods`.
- `schemas/project-line.schema.js` — `periods` on Add / Extras / Patch schemas.
- `inbox.service.js` — message SELECT + priceInput + duration string ("…, 3 weeks").

### Client
- `project.types.ts` `QuoteLine.periods`; `quote-line.util.ts` `pricingInput` carries it.
- `project.service.ts` — `addQuoteItem`/`setLineExtras` take `periods`; new
  `setQuoteItemPeriods(projectId, lineId, periods)`.
- `estimate-item-row.component.ts` — QTY cell now an editable **count** for time items
  (was static `× 1`); TIME cell edits **periods** via new `periodsChange`.
- `project-estimate.component.ts` — `onPeriodsChange` → `setQuoteItemPeriods`; seeds
  `quickPeriods` into the quick-view edit path.
- `quick-view-dialog.component.ts` — `periods` signal; **count = footer "Qty"** (always
  visible for a time item, even with a cart); **duration = a stepper + its unit word
  ("Weeks")** — in the footer beside Qty when there's no cart, in the cart row when there
  is. No "How many / How long / for" wording. CTA total = rate × qty × periods; add/update
  emit `periods`; `initialPeriods` seeds the edit. `resolvedUnit` detects time from the
  parent OR a variant child's unit (fixes the Food Truck, whose `unit` is null on the
  parent and `time` only on its variant rows).
- `addon-multipicker.component.ts` — cart parent row: for a time item the single stepper is
  the **duration (periods)** + unit ("Weeks"); the count stays in the footer Qty. Subtotal
  = cost × qty × periods; install basis stays one-period.
- `project-marketplace.component.ts` — add path threads `periods`.
- **Quick-view volume-tier pricing (Liam 2026-12-09):** a hire like the armchair prices
  ONLY in volume tiers (`base_price` + variant price both null), so the footer total read
  £0. New `unitPrice` computed resolves variant price → **`tierUnitPrice`** (SSOT) for the
  current count → base; CTA + cart row now show `tier × qty × periods`. The **Volume
  pricing** heading gains a `· per week` suffix for time items so the tier unit is explicit.
- **Project Costs rail → view-only (Liam 2026-12-09):** `project-quote-rail.component.ts`
  now lists each line as **name + line total + remove (X)** — the per-line qty stepper and
  `/ time` rate line are gone (a single stepper is ambiguous once count/duration split).
  Editing lives in the estimate ("Go to Ballpark"). Removed the orphaned `qtyChanged`
  output + `onQtyChange` host handler + the unused `QtyInputComponent` import.
- **Estimate row rate line for tier-priced items (Liam 2026-12-09):** the per-unit rate
  under QTY/TIME was gated on `basePrice != null`, hiding it for tier-priced hires like the
  armchair (base null). Guard is now `displayUnit() > 0` — `displayUnit` already resolves
  the volume-tier price via the SSOT, so the armchair now shows e.g. "£85 per week".
- `inbox-project.component.ts` + `agent-rail.component.ts` — negotiation line-total
  previews read `periods` from the embedded line / context.

## Verify
- Golden contract test: **36/36**.
- `ng serve` (:4202): clean build, no TS errors.

## Canonical layout (Liam, 2026-12-09)
- **Count = footer "Qty"** on every quick-view (always visible for a time item).
- **Duration = a single stepper + its unit** ("Weeks"): in the footer beside Qty when the
  item has no cart; in the "Your selection" row when it does.
- No "How many / How long / for" — just **Qty** and the unit word.
- Estimate stays the QTY / TIME two-column reference.

## QC on :4202 (dev2)
1. **Armchair (time + variant → cart):** footer **Qty**; cart row `– 1 + Weeks` (duration);
   Total line follows.
2. **Food Truck (time + extras → cart):** same — footer **Qty**, cart row `– 1 + Weeks`
   (this is the one that previously had no Qty / wasn't read as time).
3. **A time item with no add-ons (e.g. Disco Ball):** footer shows **Qty** + a duration
   stepper (**Weeks**) side by side.
4. **A count item (poster):** footer just **Qty**, no duration.
5. **Estimate:** a time line's QTY edits count, TIME edits duration, independently.
6. **Re-open an existing time line:** count + duration seed from the saved line.
