// pV2-06d — the marketplace SUPPLIERS endpoints, extracted from marketplace.js
// (STORE-01 architect audit F-2 — keep marketplace.js under the 300-line route
// alarm). Mounted on the gated v2 router at /marketplace (BEFORE the main
// marketplace router), so these inherit authenticate + requireActiveMembership.
// Public marketplace fields only — financial columns are NEVER projected here.
//
//   GET /api/marketplace/suppliers/options          → filter-dropdown list
//   GET /api/marketplace/suppliers?cat&q&offset     → suppliers browse (envelope)
//   GET /api/marketplace/suppliers/:id              → storefront projection
//   GET /api/marketplace/suppliers/:id/subcategories → storefront subcat cards

const router = require('express').Router();
const { z } = require('zod');
const pool = require('../db/pool');
const { PAGE_SIZE } = require('../schemas/marketplace-query.schema');
const { SuppliersQuerySchema } = require('../schemas/marketplace-suppliers.schema');

/** pV2-STORE-CAT-DISPLAY-01 — the item-visibility scope for a store's counts,
 *  mirroring GET /api/marketplace/items: the OWNER of the store (and a ballpark
 *  admin) sees their whole catalogue (draft/pending/inactive), so their counts
 *  must too; everyone else sees live + approved only. Returns a SQL fragment
 *  (no user input — orgId is the validated URL param, alias is a literal), or ''
 *  for owner/admin. Keeps rail counts == the /items grid for the same scope. */
function ownerVisibleFilter(req, orgId, alias = 'i') {
  // ?scope=public (the Shopfront preview) forces the PUBLIC item set for EVERY
  // viewer — so an owner/admin previewing the Shopfront sees only the categories/
  // subcats a customer would (those with active+approved items), not ones holding
  // only drafts/pending. Mirrors the /items grid's scope=public override.
  if (req.query.scope === 'public') {
    return `AND ${alias}.status = 'active' AND ${alias}.approval_status = 'approved'`;
  }
  const isOwner = req.user?.org_id === orgId;
  const isAdmin = req.user?.role === 'ballpark_admin';
  return (isOwner || isAdmin)
    ? ''
    : `AND ${alias}.status = 'active' AND ${alias}.approval_status = 'approved'`;
}

/** GET /api/marketplace/suppliers/options — lightweight supplier list for
 *  the filter dropdown (id, name, item count).
 *
 *  Scope is viewer-aware (mirrors ownerVisibleFilter): an AGENT browsing sees
 *  only suppliers with a live, approved item (there's nothing to browse at a
 *  supplier with no public catalogue). A BALLPARK ADMIN working the Approvals
 *  grid must ALSO see suppliers whose only items are pending/draft — a brand-new
 *  supplier's first submission has no approved item yet, so an approved-only list
 *  would hide that supplier from the Approvals supplier filter and the admin could
 *  never narrow the grid to find its pending item (pV2-STORE-APPROVALS-SUPPLIER-01).
 *  The admin filter matches the approvals grid's base scope (non-deleted,
 *  top-level, non-component) so the dropdown and the grid agree. */
router.get('/suppliers/options', async (req, res, next) => {
  try {
    const isAdmin = req.user?.role === 'ballpark_admin';
    const itemFilter = isAdmin
      ? `i.deleted_at IS NULL AND i.type IS DISTINCT FROM 'component' AND i.parent_item_id IS NULL`
      : `i.deleted_at IS NULL AND i.status = 'active' AND i.approval_status = 'approved' AND i.type IS DISTINCT FROM 'component' AND i.parent_item_id IS NULL`;
    const r = await pool.query(
      // Cross-org supplier read: use supplier_directory — the owner-run public
      // directory view that bypasses orgs RLS (which would hide every other
      // supplier's row and empty the marketplace) and scopes to supplier + active
      // + not-deleted. orgs_public is security_invoker (own-org) and can't do this.
      `SELECT o.id, o.name, COUNT(i.id) AS item_count
         FROM supplier_directory o
         JOIN items i ON i.org_id = o.id
        WHERE ${itemFilter}
        -- BE-00129 — orgs_public is a VIEW (no PK), so Postgres can't infer the
        -- o.id → o.name functional dependency; every selected non-aggregate must
        -- be grouped (a base-table GROUP BY o.id would have sufficed).
        GROUP BY o.id, o.name
        ORDER BY o.name ASC`
    );
    res.json(r.rows.map((row) => ({ id: row.id, name: row.name, count: Number(row.item_count) })));
  } catch (err) { next(err); }
});

/** GET /api/marketplace/suppliers?cat&q&offset — the suppliers browse.
 *  Same paginated envelope as items. A supplier = an org of type
 *  'supplier' with at least one active approved item; `cat` narrows to
 *  suppliers serving that category (EXISTS, not join-fanout). */
router.get('/suppliers', async (req, res, next) => {
  try {
    const parsed = SuppliersQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid query',
        details: z.flattenError(parsed.error).fieldErrors,
      });
    }
    const { cat, q, offset } = parsed.data;
    const vals = [];
    // BE-00115 — cross-org: read suppliers from the orgs_public VIEW (it already
    // enforces supplier + active + not-deleted; base orgs is RLS-hidden cross-org).
    const where = [];
    if (q) {
      vals.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
      where.push(`(o.name ILIKE $${vals.length} OR o.description ILIKE $${vals.length})`);
    }
    if (cat) { vals.push(cat); }
    // Tree-aware category filter (mirrors the /items browse): items classify at ANY
    // depth, so selecting a top-level category must match its whole subtree. A flat
    // `category_id = $cat` dropped suppliers whose items sit only in subcategories
    // (e.g. a florist with everything under Bouquets/Centrepieces vanished) and
    // undercounted the rest — the "damaged filter".
    const catClause = cat ? `AND i.category_id IN (
      WITH RECURSIVE cat_tree AS (
        SELECT id FROM categories WHERE id = $${vals.length}
        UNION ALL
        SELECT c2.id FROM categories c2 JOIN cat_tree ON c2.parent_id = cat_tree.id
      ) SELECT id FROM cat_tree)` : '';
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    vals.push(PAGE_SIZE, offset);
    const r = await pool.query(
      `SELECT o.id, o.handle, o.name, o.description, o.logo_url, o.cover_image_url, o.image_display, o.city,
              COUNT(i.id) AS item_count,
              -- Derived supplier categories (pV2-MKT-CATGROUP-01): the top-level categories
              -- this supplier stocks, PRIMARY first (most items), each with its count — the
              -- suppliers view places a supplier under its primary category only (no dupes).
              (SELECT json_agg(tc ORDER BY tc.cnt DESC, tc.sort NULLS LAST, tc.name)
                 FROM (
                   SELECT t.id, t.name, t.icon_name AS icon, t.sort_order AS sort, COUNT(*) AS cnt
                     FROM items i2
                     CROSS JOIN LATERAL public.category_top(i2.category_id) t
                    WHERE i2.org_id = o.id AND i2.deleted_at IS NULL
                      AND i2.status = 'active' AND i2.approval_status = 'approved'
                      -- Exclude the private build-up library (cost components + child
                      -- options) so the derived category matches the /items grid — else a
                      -- supplier with many 'Component' lines mis-groups under "Component".
                      AND i2.type IS DISTINCT FROM 'component' AND i2.parent_item_id IS NULL
                      AND t.id IS NOT NULL
                    GROUP BY t.id, t.name, t.icon_name, t.sort_order
                 ) tc
              ) AS top_categories,
              COUNT(*) OVER() AS total
         FROM supplier_directory o
         JOIN items i ON i.org_id = o.id AND i.deleted_at IS NULL
              AND i.status = 'active' AND i.approval_status = 'approved'
              -- Browse count + presence follow the /items grid: exclude the private
              -- build-up library (components + child options), never marketplace-visible.
              AND i.type IS DISTINCT FROM 'component' AND i.parent_item_id IS NULL ${catClause}
        ${whereSql}
        -- BE-00129 — group every selected orgs_public column (it's a VIEW, no PK
        -- functional dependency; see /suppliers/options above). v2dev: city is the
        -- public locality from orgs_public (address_locality definer — supplier only).
        GROUP BY o.id, o.handle, o.name, o.description, o.logo_url, o.cover_image_url, o.image_display, o.city
        ORDER BY o.name ASC
        LIMIT $${vals.length - 1} OFFSET $${vals.length}`,
      vals
    );
    const total = r.rows.length ? Number(r.rows[0].total) : 0;
    const items = r.rows.map((row) => ({
      id: row.id,
      handle: row.handle ?? null,
      name: row.name,
      city: row.city ?? null, // v2dev: public locality via orgs_public (address_locality)
      description: row.description,
      logoUrl: row.logo_url,
      coverUrl: row.cover_image_url,
      imageDisplay: row.image_display ?? null,
      count: Number(row.item_count),
      topCategories: row.top_categories ?? [],
    }));
    res.json({ items, total, hasMore: offset + items.length < total });
  } catch (err) { next(err); }
});

/** GET /api/marketplace/suppliers/:id — the storefront projection:
 *  identity + contact + per-category item counts. Items come from
 *  /items?supplier= (one list path). NOTE: financial columns are NEVER
 *  projected here — marketplace-public fields only. */
router.get('/suppliers/:id', async (req, res, next) => {
  try {
    // Accept EITHER the org UUID or the human handle (sk-projections) — pV2-BPIN-01.
    const key = String(req.params.id || '');
    if (!key || key.length > 200) return res.status(400).json({ error: 'Invalid id' });
    // Cross-org shopfront read via supplier_directory (owner-run; bypasses orgs RLS,
    // which hides the base orgs row cross-org). The directory exposes the marketplace-
    // card columns + `website` (0021 — public supplier info, surfaced on the Quick View
    // supplier-profile pane, pV2-STORE-QUICKVIEW-SUPPLIER-01). Other contact PII
    // (line1/postcode/phone/email) is NOT in the view (contact runs through the
    // platform inbox) and is nulled below. city/country ARE public locality (via the
    // address_locality definer — supplier only).
    const r = await pool.query(
      `SELECT id, handle, name, description, website, social_links, logo_url, cover_image_url, images, city, country
         FROM supplier_directory
        WHERE (id::text = $1 OR handle = $1)`,
      [key]
    );
    // supplier_directory is active-supplier only (type='supplier' AND status='active'),
    // so a supplier that isn't live yet (newcomer awaiting approval, or suspended) misses
    // here. The people who MUST still open it are the ballpark admin (approving/editing it)
    // and its OWNER (viewing their own store after a context switch) — both need it BEFORE
    // it goes active. So fall back to the orgs row directly, and let RLS decide WHO: the
    // read rides the pinned client, and orgs_self (0002: USING id = app_current_org() OR
    // app_is_admin()) returns the row only to the org's own active context or a ballpark
    // admin. A public/agent viewer matches neither → 0 rows → stays 404, so inactive
    // suppliers never leak to the marketplace. (Active suppliers resolve above and never
    // reach this.)
    if (!r.rows.length) {
      const a = await pool.query(
        `SELECT o.id, o.handle, o.name, o.description, o.website, o.social_links, o.logo_url, o.cover_image_url, o.images,
                loc.city, loc.country
           FROM orgs o
           LEFT JOIN LATERAL address_locality(o.primary_address_id) loc(city, country) ON true
          WHERE (o.id::text = $1 OR o.handle = $1) AND o.deleted_at IS NULL
          LIMIT 1`,
        [key]
      );
      if (a.rows.length) r.rows = a.rows;
    }
    if (!r.rows.length) return res.status(404).json({ error: 'Supplier not found' });
    const orgId = r.rows[0].id; // resolved UUID — key may be a handle
    // pV2-STORE-CAT-DISPLAY-01 — counts must match the /items list SCOPE, or the
    // rail and the grid disagree. The owner of the store (and a ballpark admin)
    // sees their whole catalogue in the list (draft/pending/inactive), so their
    // counts must include those too; the public sees live+approved only. Also
    // note: no c.is_active/deleted_at gate on the category — display follows the
    // items (a category with ≥1 in-scope item shows, whatever its status).
    const liveFilter = ownerVisibleFilter(req, orgId, 'i');
    // LEFT JOIN + COALESCE so null-category items (e.g. freshly-pulled, awaiting
    // classification) are NEVER dropped — they surface under an 'uncategorised'
    // bucket the admin can browse + classify (pV2-STORE-EXTRACT-01). Excludes
    // child options/components (parity with the /items grid).
    // v2dev (0015): items carry ONE category_id at ANY depth, so the MACRO rail must
    // roll each item up to its TOP-LEVEL ancestor (walk parent_id to the root) and
    // count there — else a deep classification shows as if it were a top category.
    // Drilling a macro then uses /suppliers/:id/subcategories for the deeper nodes.
    const cats = await pool.query(
      `SELECT COALESCE(top.id::text, 'uncategorised') AS id,
              COALESCE(top.name, 'Uncategorised')     AS name,
              COUNT(*) AS item_count
         FROM items i
         LEFT JOIN LATERAL (
           WITH RECURSIVE up AS (
             SELECT id, parent_id, name FROM categories WHERE id = i.category_id
             UNION ALL
             SELECT c.id, c.parent_id, c.name FROM categories c JOIN up ON c.id = up.parent_id
           ) SELECT id, name FROM up WHERE parent_id IS NULL LIMIT 1
         ) top ON true
        WHERE i.org_id = $1 AND i.deleted_at IS NULL
          AND i.type IS DISTINCT FROM 'component' AND i.parent_item_id IS NULL ${liveFilter}
        GROUP BY top.id, top.name
        ORDER BY (top.id IS NULL), top.name ASC`,
      [orgId]
    );
    // pV2-STORE-WHATS-HOT-01 — "What's Hot" count drives the shopfront menu link.
    // v2dev: item tags live in item_tags → tags vocab (matched by name). Count the
    // store's in-scope items linked to the "What's Hot" vocab tag (liveFilter keeps
    // this == the item grid's scope for this viewer).
    const hotR = await pool.query(
      `SELECT COUNT(DISTINCT i.id)::int AS n
         FROM items i
         JOIN item_tags it ON it.item_id = i.id AND it.deleted_at IS NULL
         JOIN tags t ON t.id = it.tag_id AND t.deleted_at IS NULL
        WHERE i.org_id = $1 AND i.deleted_at IS NULL
          AND i.type IS DISTINCT FROM 'component' AND i.parent_item_id IS NULL ${liveFilter}
          AND lower(t.name) = lower($2)`,
      [orgId, "What's Hot"]
    );
    const hotCount = hotR.rows[0]?.n ?? 0;
    const row = r.rows[0];
    res.json({
      id: row.id,
      handle: row.handle ?? null, // human URL id (pV2-BPIN-01)
      name: row.name,
      city: row.city ?? null, // v2dev: public locality via orgs_public (address_locality)
      country: row.country ?? null,
      hotCount,
      // Full street address is NOT public (BE-00115) — only city/country above.
      address: null,
      phone: null,
      email: null,
      // website IS public (0021) — the supplier's own stated URL, shown as a link
      // pill on the Quick View supplier-profile pane (opens in a new tab).
      website: row.website ?? null,
      // pV2-SOCIAL-LINKS-01 — public social presence (jsonb map), shown as an icon
      // row beside the website pill on the supplier-profile pane.
      socialLinks: (row.social_links && typeof row.social_links === 'object') ? row.social_links : {},
      description: row.description,
      logoUrl: row.logo_url,
      coverUrl: row.cover_image_url,
      // orgs.images is NOT NULL DEFAULT '[]' — pg parses jsonb to a JS array.
      images: row.images ?? [],
      categories: cats.rows.map((c) => ({ id: c.id, name: c.name, count: Number(c.item_count) })),
    });
  } catch (err) { next(err); }
});

/** GET /api/marketplace/suppliers/:id/subcategories — the storefront's
 *  subcat-card grid (pV2-CARDS-01 QC #5, CARDS.md image 7): one row per
 *  subcategory the supplier has live items in, with the first item's
 *  image as the card cover. parentId lets the client drill the Store
 *  tab to cat+sub in one navigation.
 *  PERF (audit cards-F-3): the first-image lookups are correlated
 *  subqueries — O(rows) against items, fine at the typical 10–50
 *  subcats per supplier. If a supplier ever carries 100+, precompute a
 *  cover column on categories instead of widening this query. */
router.get('/suppliers/:id/subcategories', async (req, res, next) => {
  try {
    // Accept the handle OR the UUID (pV2-BPIN-01); resolve to the org UUID for the
    // scoped queries below.
    const key = String(req.params.id || '');
    if (!key || key.length > 200) return res.status(400).json({ error: 'Invalid id' });
    const sup = await pool.query('SELECT id FROM supplier_directory WHERE (id::text = $1 OR handle = $1)', [key]);
    // Fallback (mirrors GET /suppliers/:id): resolve the org id directly from orgs for a
    // not-yet-active supplier so the rail loads while an admin approves it / an owner views
    // their own store. RLS (orgs_self) scopes WHO: own active context or a ballpark admin;
    // a public/agent viewer matches neither → 0 rows → stays 404.
    if (!sup.rows.length) {
      const a = await pool.query('SELECT id FROM orgs WHERE (id::text = $1 OR handle = $1) AND deleted_at IS NULL LIMIT 1', [key]);
      if (a.rows.length) sup.rows = a.rows;
    }
    if (!sup.rows.length) return res.status(404).json({ error: 'Supplier not found' });
    const orgId = sup.rows[0].id;
    // Two row kinds, one shape: real subcats + a CATCH-ALL row per category
    // for the supplier's items that have a category but no subcat (the
    // screenshot's "Catering / 3 items" card). Catch-all drills cat-only.
    // pV2-STORE-CAT-DISPLAY-01 — same owner/admin-aware scope as the /items list
    // so the rail counts equal what the grid shows. Real subcats via JOIN on
    // subcategory_id (status-agnostic on the category — a subcat shows iff it has
    // ≥1 in-scope item), plus a catch-all row per category rolling up the
    // uncategorised (subcategory_id IS NULL) items to their macro.
    const liveOuter = ownerVisibleFilter(req, orgId, 'i');
    const liveCover = ownerVisibleFilter(req, orgId, 'i2');
    // v2dev (0015): ONE category_id at any depth — the chain is derived by walking
    // UP from i.category_id, emitting every ancestor that is NOT the top-level macro
    // (so a deep item contributes an L2 chip AND its L3 chip). An item classified
    // DIRECTLY at a top macro has no subcat → it rolls up as that macro's catch-all.
    // Cover = the first item's first image (image_url column dropped → images[0].url).
    const r = await pool.query(
      `SELECT sc.id, sc.name, sc.parent_id, sc.tagline, sc.sort_order, false AS is_catch_all,
              COUNT(i.id) AS item_count,
              (SELECT (i2.images -> 0 ->> 'url') FROM items i2
                WHERE i2.org_id = $1
                  AND i2.category_id IN (
                    WITH RECURSIVE st AS (
                      SELECT sc.id AS id
                      UNION ALL
                      SELECT c2.id FROM categories c2 JOIN st ON c2.parent_id = st.id
                    ) SELECT id FROM st)
                  AND i2.deleted_at IS NULL ${liveCover} AND jsonb_array_length(i2.images) > 0
                ORDER BY i2.name ASC LIMIT 1) AS cover_url
         FROM items i
         JOIN LATERAL (
           WITH RECURSIVE up AS (
             SELECT id, parent_id FROM categories WHERE id = i.category_id
             UNION ALL
             SELECT c.id, c.parent_id FROM categories c JOIN up ON c.id = up.parent_id
           ) SELECT id FROM up WHERE parent_id IS NOT NULL  -- exclude the top-level macro
         ) AS node ON true
         JOIN categories sc ON sc.id = node.id
        WHERE i.org_id = $1 AND i.deleted_at IS NULL
          AND i.type IS DISTINCT FROM 'component' AND i.parent_item_id IS NULL ${liveOuter}
        GROUP BY sc.id, sc.name, sc.parent_id, sc.tagline, sc.sort_order
       UNION ALL
       SELECT c.id, c.name, c.id AS parent_id, c.tagline, c.sort_order, true AS is_catch_all,
              COUNT(i.id) AS item_count,
              (SELECT (i2.images -> 0 ->> 'url') FROM items i2
                WHERE i2.org_id = $1 AND i2.category_id = c.id
                  AND i2.deleted_at IS NULL ${liveCover} AND jsonb_array_length(i2.images) > 0
                ORDER BY i2.name ASC LIMIT 1) AS cover_url
         FROM items i
         JOIN categories c ON c.id = i.category_id AND c.parent_id IS NULL  -- classified at a top macro
        WHERE i.org_id = $1 AND i.deleted_at IS NULL
          AND i.type IS DISTINCT FROM 'component' AND i.parent_item_id IS NULL ${liveOuter}
        GROUP BY c.id, c.name, c.tagline, c.sort_order
        ORDER BY sort_order ASC NULLS LAST, name ASC`,
      [orgId]
    );
    res.json(
      r.rows.map((row) => ({
        id: row.id,
        name: row.name,
        parentId: row.parent_id,
        tagline: row.tagline ?? null,
        sortOrder: row.sort_order ?? null,
        isCatchAll: row.is_catch_all,
        count: Number(row.item_count),
        coverUrl: row.cover_url,
      }))
    );
  } catch (err) { next(err); }
});

module.exports = router;
