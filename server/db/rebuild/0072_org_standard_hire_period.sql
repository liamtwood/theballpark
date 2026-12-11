-- pV2-STORE-HIRE-UNIT-01 — org standard hire period (supplier rental window).
--
-- Rental suppliers price per HIRE, not per calendar day: the quoted price covers
-- a standard window (Yahire ~5 days, Juno ~1–3 days). We store that window as a
-- MIN/MAX day range (numeric so it can read as "5 days", "1–3 days", "up to 5
-- days") and show it as context on `hire`-unit items. It does NOT multiply price
-- (informational — the price is the hire; longer hires are negotiated).
-- Edited on the Profile Terms & Conditions card. Additive + nullable.
alter table public.orgs
  add column if not exists standard_hire_min_days integer,
  add column if not exists standard_hire_max_days integer;

-- Expose on the owner-run supplier_directory (the public cross-org read that
-- bypasses orgs RLS — project_supplier_directory_pattern) so the marketplace /
-- item context line can read a supplier's hire window cross-org. Trailing columns
-- (CREATE OR REPLACE can only append); re-assert security_barrier = true (a plain
-- CREATE OR REPLACE drops it — the owner-run view must keep the barrier to block
-- predicate-pushdown leaks). Deliberately NOT a deposit path: deposits stay on
-- orgs, engagement-scoped like terms_pdf_url.
create or replace view public.supplier_directory with (security_barrier = true) as
  select o.id, o.ref, o.name, o.description, o.website, o.logo_url,
         o.cover_image_url, o.image_display, o.images, loc.city, loc.country, o.handle,
         o.social_links, o.standard_hire_min_days, o.standard_hire_max_days
    from public.orgs o
    left join lateral public.address_locality(o.primary_address_id) loc(city, country) on true
   where o.type = 'supplier'::text and o.status = 'active'::text and o.deleted_at is null;
revoke all on public.supplier_directory from public;
revoke all on public.supplier_directory from anon, authenticated;
grant select on public.supplier_directory to web_app_user;

-- ── time_unit codelist: 'standard' ───────────────────────────────────────────
-- The hire window is a time granularity VALUE, not a new item unit: a `time`-unit
-- item whose Specify = 'standard' is priced as a flat hire (the supplier's standard
-- window), NOT rate × periods. Reads its label from orgs.standard_hire_{min,max}_days.
-- Idempotent (NOT EXISTS guard), mirrors 0035.
insert into public.reference_codelist_values (codelist_id, code, label, symbol, sort_order, is_active)
select (select id from public.reference_codelists where name = 'time_unit'), 'standard', 'Standard hire', null, 6, true
where not exists (
  select 1 from public.reference_codelist_values rv
  where rv.codelist_id = (select id from public.reference_codelists where name = 'time_unit')
    and rv.code = 'standard'
);
