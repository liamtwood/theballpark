-- pV2-SUPPLIER-CART-DEMAND-01 — "Most Added This Month".
--
-- How many project carts each of a supplier's items has been added to THIS calendar month,
-- so a supplier sees which of their items are popular (count) and which are most valuable
-- (Σ list price × line quantity). Powers the /settings/profile "Most Added This Month" card.
--
-- SECURITY (mirrors the supplier_directory RLS-bypass pattern, 0019/0021):
--   * Owner-owned plain view (NOT security_invoker) → bypasses project_items RLS, so it can
--     count carts across ALL agencies' projects (the whole point — demand is cross-agency).
--   * SELF-SCOPED to the caller's own items via `i.org_id = app_current_org()`, so a caller
--     only ever gets rows for THEIR OWN items — DB-enforced, no app-layer trust needed.
--   * Exposes ONLY (item_id, in_carts, cart_value) — never a project, agency, or budget row.
--     Budget stays agency-private. No per-project / per-agency detail leaves the DB.
--   * security_barrier = true blocks predicate-pushdown leaks.
drop view if exists public.supplier_item_cart_demand;
create view public.supplier_item_cart_demand with (security_barrier = true) as
  select pi.item_id,
         count(distinct pi.project_id)::int as in_carts,
         coalesce(sum(coalesce(i.base_price, 0) * coalesce(pi.quantity, 1)), 0)::numeric as cart_value
    from public.project_items pi
    join public.items i on i.id = pi.item_id
   where i.org_id = public.app_current_org()            -- caller's OWN items only (DB-enforced)
     and pi.deleted_at is null                            -- exclude removed / soft-deleted
     and pi.status = 'active'                             -- exclude cancelled
     and pi.item_id is not null                           -- skip custom (non-catalogue) lines
     and pi.created_at >= date_trunc('month', now())      -- this calendar month
   group by pi.item_id;

revoke all on public.supplier_item_cart_demand from public;
-- Supabase stamps anon/authenticated with default privileges at CREATE; strip them
-- so only the app role (web_app_user, RLS-enforced) can read this owner-run view.
revoke all on public.supplier_item_cart_demand from anon, authenticated;
grant select on public.supplier_item_cart_demand to web_app_user;
