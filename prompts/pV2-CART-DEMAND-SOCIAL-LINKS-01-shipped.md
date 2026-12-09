# pV2-CART-DEMAND-01 + pV2-SOCIAL-LINKS-01 — shipped

**Promoted to preview:** v0.13.0 (build v2.1312), 2026-12-09.

Two supplier-facing features, promoted together.

## 1. "What producers are adding" (pV2-STORE-CART-DEMAND-01)
A card on the supplier Profile page showing which of the org's own items are in
agencies' project carts **this calendar month**, ranked by number of adds, with a
toggle to rank by value (Σ base_price × qty) instead. A #1 hero row + ranked list.

- **DB:** `server/db/rebuild/0069_cart_demand_counts.sql` — owner-run view
  `supplier_item_cart_demand`, `security_barrier=true`, self-scoped via
  `app_current_org()`, aggregates only (item_id, in_carts, cart_value); never a
  project/budget row. Grants: `web_app_user` SELECT only; `public` + `anon` +
  `authenticated` revoked.
- **Server:** `item.service.js` `cartDemand()` (double-scoped on `org_id`) +
  `GET /api/store/items/cart-demand` in `store-items.js` (declared before `/:id`).
- **Client:** `most-added-card.component.ts` (OnPush, httpResource), gated to
  suppliers on the Profile page.

## 2. Social links (pV2-SOCIAL-LINKS-01)
Every org can set LinkedIn / Facebook / Instagram / X / YouTube URLs on the Profile
page (save-on-blur, shared save-state pill). They render as an icon row on the
marketplace supplier-profile pane, beside the website pill. (No TikTok — lucide has
no brand icon.)

- **DB:** `server/db/rebuild/0070_org_social_links.sql` — `orgs.social_links jsonb
  NOT NULL DEFAULT '{}'`; recreates `supplier_directory` adding `social_links` and
  **re-asserts `security_barrier=true`** (a prior bare CREATE OR REPLACE in 0066 had
  dropped it). `anon`/`authenticated` grants revoked.
- **Server:** `org-profile.util.js` (read + whole-map update, blanks dropped),
  `organisation.schema.js` (per-platform URL validation, unknown keys stripped),
  marketplace `GET /suppliers/:id` returns `socialLinks`.
- **Client:** shared `shared/social-links.ts` (platform list + icons, reused both
  sides), `profile-social-section.component.ts` (editor card), supplier-profile-pane
  display; lucide icons registered in `app.config.ts`.

## Audit (3 parallel dimension reviews + live-DB checks)
No cross-org leak, no correctness bugs. Fixes folded into this ship: save-state pill
on the social card; `inCarts` returned as `Number`; `anon`/`authenticated` grants
stripped on both views. **Deferred (LOW, non-exploitable):** server-side URL-scheme
restriction (Angular `[href]` already neutralises `javascript:`/`data:`); the
metric-toggle tablist a11y semantics (sort toggle, not real tabs).

## Promote mechanics
- Migrations `0069` + `0070` applied to the **preview** DB (efqmhtnsxbbgxcfoyftj)
  before the code push, so deployed code never queries missing columns. Already
  applied to **dev** (jwerngwvensmmhwrcgul) during the build.
- Version gate: `environment.staging.ts` chip → Preview v0.13.0; `changelog.json`
  preview[0] added.
