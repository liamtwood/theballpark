-- Rebuild migration 0071 — qty/time split on a project line (pV2-STORE-QTY-TIME-01).
--
-- A `time` item is "N items for a period of time": it needs TWO numbers, not one —
-- HOW MANY (count) and HOW LONG (duration). Until now a single `quantity` column
-- did double duty: a count for each/per_guest/platter, but the DURATION for a
-- `time` line (the estimate's TIME stepper wrote quantity). That collapses the two
-- and breaks volume pricing — the tier bands key off the COUNT (10+ chairs → £85),
-- but with one number "10 weeks of 1 chair" wrongly trips the bulk tier.
--
-- Fix: `quantity` means COUNT for every unit (so the tier lookup is unambiguous),
-- and a new nullable `periods` carries the DURATION (null ⇒ 1, only ever set for
-- `time` lines). The per-line formula becomes rate × quantity × COALESCE(periods,1)
-- — see line-pricing.js / line-total.util.js (the SSOT pair) + its golden test.
--
-- Additive + idempotent: the column adds NULL for existing rows, and the one-time
-- data move only touches time lines that haven't been split yet (periods IS NULL).

alter table public.project_items
  add column if not exists periods numeric;

comment on column public.project_items.periods is
  'pV2-STORE-QTY-TIME-01 — HOW LONG: the duration (number of time_units) for a `time` line. NULL ⇒ 1. Only meaningful when unit = ''time''; quantity carries HOW MANY (the count) for every unit.';

-- One-time split: existing `time` lines stored the duration in `quantity`. Move it
-- to `periods` and reset the count to 1. The `periods IS NULL` guard makes this safe
-- to re-run and leaves already-split (post-feature) lines untouched.
update public.project_items
   set periods = quantity,
       quantity = 1
 where unit = 'time'
   and periods is null;
