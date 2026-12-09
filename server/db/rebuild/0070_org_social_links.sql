-- pV2-SOCIAL-LINKS-01 — org social links (EVERY org, not supplier-only).
--
-- A small map of the org's social presence, edited on the Profile card and shown
-- on the marketplace supplier profile. Stored as one jsonb map keyed by platform
-- (linkedin / facebook / instagram / x / youtube) so adding a platform later needs
-- no migration. Additive + nullable-equivalent (defaults to '{}').
alter table public.orgs
  add column if not exists social_links jsonb not null default '{}'::jsonb;

-- Expose it on the owner-run supplier_directory (the public cross-org read that
-- bypasses orgs RLS — project_supplier_directory_pattern) so the marketplace
-- supplier profile can surface the links. Trailing column (CREATE OR REPLACE can
-- only append); re-assert security_barrier = true, which 0066's CREATE OR REPLACE
-- dropped (the owner-run view already bypasses RLS; the barrier blocks predicate-
-- pushdown leaks).
create or replace view public.supplier_directory with (security_barrier = true) as
  select o.id, o.ref, o.name, o.description, o.website, o.logo_url,
         o.cover_image_url, o.image_display, o.images, loc.city, loc.country, o.handle,
         o.social_links
    from public.orgs o
    left join lateral public.address_locality(o.primary_address_id) loc(city, country) on true
   where o.type = 'supplier'::text and o.status = 'active'::text and o.deleted_at is null;
revoke all on public.supplier_directory from public;
-- Strip Supabase's default anon/authenticated grants (owner-run view must only be
-- readable by the RLS-enforced app role).
revoke all on public.supplier_directory from anon, authenticated;
grant select on public.supplier_directory to web_app_user;
