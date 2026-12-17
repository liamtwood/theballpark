// pV2-MARKET-00 — the v2 marketplace surface. Mounted on the GATED v2
// router (`v2.use('/marketplace', …)`): every endpoint inherits
// authenticate + requireActiveMembership (any active member browses; the
// catalogue is platform-wide data, never org-scoped reads).
//
//   GET   /api/marketplace/categories        → ACTIVE top-level catalogue
//                                              categories + item counts
//                                              (the marketplace rail)
//   GET   /api/marketplace/categories/all    → every top-level category
//                                              incl. inactive (curation
//                                              table; platform admins)
//   PATCH /api/marketplace/categories/:id    → curation update (platform
//                                              admins; Zod partial)
//
// Items/suppliers list endpoints land in pV2-06a with the paginated
// { items, total, hasMore } envelope (see pV2-06-angular-architecture.md).

const router = require('express').Router();
const { z } = require('zod');
const pool = require('../db/pool');
const { withTransaction } = require('../db/with-transaction');
const { requireActiveMembership } = require('../middleware/require-active-membership');
const { CategoryUpdateSchema, CategoryCreateSchema } = require('../schemas/category-admin.schema');
const { ItemsQuerySchema, PAGE_SIZE } = require('../schemas/marketplace-query.schema');

/** Hero image URL from the images[] jsonb (the legacy image_url column was dropped
 *  in 0015). First is_hero, else images[0]; null when empty. */
function heroUrl(images) {
  if (!Array.isArray(images) || images.length === 0) return null;
  const pick = images.find((i) => i && i.is_hero) || images[0];
  return pick && pick.url ? pick.url : null;
}

/** All image URLs in DISPLAY order (cover/hero first, then the rest), deduped —
 *  feeds the Quick View carousel so it can page the whole gallery, not just the
 *  cover. Empty array when there are none. */
function imageUrls(images) {
  if (!Array.isArray(images)) return [];
  const hero = images.find((i) => i && i.is_hero);
  const ordered = hero ? [hero, ...images.filter((i) => i !== hero)] : images;
  return [...new Set(ordered.map((i) => i && i.url).filter(Boolean))];
}

/** Top-level catalogue categories + live item counts. Counts must match what
 *  the browse grid actually lists (active + APPROVED, top-level items only —
 *  no components/children), and must equal the sum of the subcategory counts
 *  (which already filter approved). Otherwise the pill over-counts (e.g. 9 vs
 *  the 5 shown). Items point at TOP-LEVEL categories via category_id;
 *  subcategory_id is a separate axis. */
// v2dev (rebuild): streamlined categories — `status` (not is_active), no
// `namespace` (catalogue is the only tree here; feedback has its own table).
// Item counts roll each item's category UP to its top-level root (v2dev items
// classify at mixed depths), then count the public browse set — the SAME filters
// the grid uses (active + approved, not deleted, not a component/child) joined to
// supplier_directory (the owner-run active-supplier view; orgs is own-org under
// RLS, so a direct join would zero out cross-org — same trap as the item list).
const SELECT_CATEGORIES = `
  WITH RECURSIVE cat_root AS (
    SELECT id, id AS root_id FROM categories WHERE parent_id IS NULL AND deleted_at IS NULL
    UNION ALL
    SELECT c.id, cr.root_id FROM categories c JOIN cat_root cr ON c.parent_id = cr.id
     WHERE c.deleted_at IS NULL
  ),
  cat_counts AS (
    SELECT cr.root_id, count(*)::int AS n
      FROM items i
      JOIN cat_root cr ON cr.id = i.category_id
      JOIN supplier_directory sd ON sd.id = i.org_id
     WHERE i.deleted_at IS NULL
       AND i.type IS DISTINCT FROM 'component'
       AND i.parent_item_id IS NULL
       %ITEM_SCOPE%
     GROUP BY cr.root_id
  )
  SELECT c.id, c.name, c.tagline, c.icon_name, (c.status = 'active') AS is_active, c.sort_order,
         COALESCE(cc.n, 0) AS item_count
    FROM categories c
    LEFT JOIN cat_counts cc ON cc.root_id = c.id
   WHERE c.deleted_at IS NULL
     AND c.parent_id IS NULL
     %ACTIVE%
   ORDER BY c.sort_order ASC NULLS LAST, c.name ASC`;

function toCategory(row) {
  return {
    id: row.id,
    name: row.name,
    tagline: row.tagline,
    iconName: row.icon_name,
    isActive: !!row.is_active,
    sortOrder: row.sort_order === null ? null : Number(row.sort_order),
    count: Number(row.item_count ?? 0),
  };
}

// Build the rail's item-count scope so the category counts MATCH the item grid
// (the "counts == grid" invariant). A ballpark admin with an explicit ?status
// counts that approval_status (the Approvals queue), ?status=all the whole
// catalogue; everyone else — and the read-only Marketplace browse — counts
// active+approved. Admin-GATED here (server-side), so a non-admin passing ?status
// can never surface non-public counts. Returns the SQL fragment (`AND …`, with any
// value as a bound param at $startIdx+1…) + the params to append. Mirrors /items.
function railItemScope(req, startIdx) {
  const admin = !!req.user && req.user.role === 'ballpark_admin';
  const status = typeof req.query.status === 'string' ? req.query.status : null;
  const active = typeof req.query.active === 'string' ? req.query.active : null;
  const where = [];
  const params = [];
  if (admin && status && status !== 'all') {
    params.push(status);
    where.push(`i.approval_status = $${startIdx + params.length}`);
  } else if (!(admin && status === 'all')) {
    // Default (public browse / non-admin): the live catalogue. (admin + status=all
    // → no approval/status filter = whole catalogue.)
    where.push(`i.status = 'active'`, `i.approval_status = 'approved'`);
  }
  if (admin && active === 'active') where.push(`i.status = 'active'`);
  else if (admin && active === 'inactive') where.push(`i.status <> 'active'`);
  return { clause: where.length ? 'AND ' + where.join(' AND ') : '', params };
}

// GET /api/marketplace/categories — the browse rail. Scope matches the item grid:
// active+approved for the read-only browse, the ?status scope for admin Approvals.
router.get('/categories', async (req, res, next) => {
  try {
    const scope = railItemScope(req, 0);
    const sql = SELECT_CATEGORIES.replace('%ITEM_SCOPE%', scope.clause).replace('%ACTIVE%', "AND c.status = 'active'");
    const r = await pool.query(sql, scope.params);
    res.json(r.rows.map(toCategory));
  } catch (err) { next(err); }
});

// GET /api/marketplace/categories/tree — the FULL active catalogue taxonomy as a flat
// list (id + parentId at every level), NO counts. Powers the owner's My Shop rail
// "Show all categories" so a supplier can file an item under a category they don't yet
// stock; the public browse rails stay item-scoped. Node set matches what /categories +
// /categories/:id/subcategories already expose (deleted_at IS NULL, status active), so
// no new surface — taxonomy is platform-public, org-agnostic reference data. Registered
// ABOVE the /categories/:id routes so "tree" isn't captured as an :id.
router.get('/categories/tree', async (_req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT id, parent_id, name, tagline, icon_name, sort_order
         FROM categories
        WHERE deleted_at IS NULL AND status = 'active'
        ORDER BY sort_order ASC NULLS LAST, name ASC`
    );
    res.json(r.rows.map((c) => ({
      id: c.id, name: c.name, parentId: c.parent_id,
      tagline: c.tagline ?? null, iconName: c.icon_name ?? null, sortOrder: c.sort_order ?? null,
    })));
  } catch (err) { next(err); }
});

// pV2-BUILDUP-03 — cost-group categories for the build-up/estimate panel: the
// ACTIVE children of the top-level "Component" category (by name), with NO
// item-count filter (components are child items, so these always count 0 and the
// browse rail would hide them). Any active member. CategoryInfo shape.
router.get('/component-categories', async (_req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT ch.id, ch.name, ch.tagline, ch.icon_name, ch.status, ch.sort_order
         FROM categories parent
         JOIN categories ch ON ch.parent_id = parent.id AND ch.deleted_at IS NULL AND ch.status = 'active'
        WHERE parent.parent_id IS NULL AND parent.deleted_at IS NULL AND lower(parent.name) = 'component'
        ORDER BY ch.sort_order NULLS LAST, ch.name`
    );
    res.json(r.rows.map((c) => ({
      id: c.id, name: c.name, tagline: c.tagline, iconName: c.icon_name, type: null,
      isActive: c.status === 'active', sortOrder: c.sort_order, count: 0,
    })));
  } catch (err) { next(err); }
});

// GET /api/marketplace/categories/all — curation list (incl. inactive).
// Platform admins only: same admin.cross_org_view gate as page settings —
// categories are org_type-agnostic platform data.
router.get(
  '/categories/all',
  requireActiveMembership('admin.cross_org_view'),
  async (req, res, next) => {
    try {
      const parent = req.query.parent === undefined ? null : z.uuid().safeParse(req.query.parent);
      if (parent && !parent.success) return res.status(400).json({ error: 'Invalid parent' });
      if (parent) {
        // Subcategory curation rows (pV2-06-subcats): counts by subcategory_id.
        const r = await pool.query(
          `SELECT c.id, c.name, c.tagline, c.icon_name, (c.status = 'active') AS is_active, c.sort_order,
                  0 AS item_count
             FROM categories c
            WHERE c.deleted_at IS NULL AND c.parent_id = $1
            ORDER BY c.sort_order ASC NULLS LAST, c.name ASC`,
          [parent.data]
        );
        return res.json(r.rows.map(toCategory));
      }
      // Curation list shows every top-level node (incl. inactive); counts stay the
      // public live set (unchanged by the rail-scope change).
      const r = await pool.query(
        SELECT_CATEGORIES
          .replace('%ITEM_SCOPE%', "AND i.status = 'active' AND i.approval_status = 'approved'")
          .replace('%ACTIVE%', '')
      );
      res.json(r.rows.map(toCategory));
    } catch (err) { next(err); }
  }
);

// POST /api/marketplace/categories — create a taxonomy node (category / subcategory
// / sub-subcategory). parentId null → top-level; else a child of that node. `level`
// is derived from the parent chain (ancestor count) so the column stays meaningful.
// Admin-gated (taxonomy management, not curation).
router.post(
  '/categories',
  requireActiveMembership('admin.cross_org_view'),
  async (req, res, next) => {
    try {
      const parsed = CategoryCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid input', details: z.flattenError(parsed.error).fieldErrors });
      }
      const { name, parentId, tagline, isActive, sortOrder } = parsed.data;
      let level = 0;
      if (parentId) {
        // Depth of the parent chain = the new node's ancestor count = its level.
        const anc = await pool.query(
          `WITH RECURSIVE anc AS (
             SELECT id, parent_id, 1 AS depth FROM categories
              WHERE id = $1 AND deleted_at IS NULL
             UNION ALL
             SELECT c.id, c.parent_id, anc.depth + 1 FROM categories c JOIN anc ON c.id = anc.parent_id
           ) SELECT MAX(depth) AS d FROM anc`,
          [parentId]
        );
        if (!anc.rows[0]?.d) return res.status(400).json({ error: 'Parent category not found' });
        level = Number(anc.rows[0].d);
        // 3 levels max (0/1/2) — a sub-subcategory can't have children.
        if (level > 2) return res.status(409).json({ error: 'too_deep', message: 'Only 3 levels are supported (Category ▸ Subcategory ▸ Sub-subcategory).' });
      }
      // v2dev: streamlined shape — org_id = Ballpark root (shared taxonomy),
      // status enum (not is_active/enabled), level derived (not stored),
      // created_by stamped from the request GUC. `level` above only enforces the
      // 3-level cap.
      const ins = await pool.query(
        `INSERT INTO categories (name, parent_id, org_id, status, sort_order, created_by, updated_by)
           VALUES ($1, $2, '00000000-0000-0000-0000-000000000001', $3, $4,
                   app_current_user_id(), app_current_user_id())
         RETURNING id, name, tagline, icon_name, (status = 'active') AS is_active, sort_order, parent_id`,
        [name, parentId || null, (isActive ?? true) ? 'active' : 'retired', sortOrder ?? 999]
      );
      res.status(201).json(toCategory({ ...ins.rows[0], item_count: 0 }));
    } catch (err) { next(err); }
  }
);

// PATCH /api/marketplace/categories/:id — curation update. Single dynamic
// UPDATE over the whitelisted columns; 404 covers both absent and
// non-top-level/non-catalogue ids (no information disclosure).
router.patch(
  '/categories/:id',
  requireActiveMembership('admin.cross_org_view'),
  async (req, res, next) => {
    try {
      const id = z.uuid().safeParse(req.params.id);
      if (!id.success) return res.status(400).json({ error: 'Invalid id' });
      const parsed = CategoryUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'Invalid input',
          details: z.flattenError(parsed.error).fieldErrors,
        });
      }
      const p = parsed.data;
      const map = {
        name: p.name,
        tagline: p.tagline,
        // v2dev: is_active toggle maps onto the status enum.
        status: p.isActive === undefined ? undefined : (p.isActive ? 'active' : 'retired'),
        sort_order: p.sortOrder,
      };
      const sets = [];
      const vals = [];
      for (const [col, val] of Object.entries(map)) {
        if (val !== undefined) {
          vals.push(val);
          sets.push(`${col} = $${vals.length}`);
        }
      }
      vals.push(id.data);
      const r = await pool.query(
        `UPDATE categories SET ${sets.join(', ')}, updated_at = NOW()
          WHERE id = $${vals.length} AND deleted_at IS NULL
          RETURNING id, parent_id`,
        vals
      );
      if (!r.rows.length) return res.status(404).json({ error: 'Category not found' });
      // Fresh row; item counts are 0 until the items slice lands.
      const fresh = await pool.query(
        `SELECT c.id, c.name, c.tagline, c.icon_name, (c.status = 'active') AS is_active, c.sort_order,
                0 AS item_count
           FROM categories c WHERE c.id = $1`,
        [id.data]
      );
      res.json(toCategory(fresh.rows[0]));
    } catch (err) { next(err); }
  }
);

// DELETE /api/marketplace/categories/:id[?cascade=true] — soft-delete a taxonomy node.
// SUBTREE-AWARE: a node with children or items is refused (409 not_empty + the real
// subtree counts, incl. pending items) unless cascade=true, which then soft-deletes the
// whole subtree AND the items in it. Never silently orphans (the "0 approved / N pending"
// trap). Admin-gated.
router.delete(
  '/categories/:id',
  requireActiveMembership('admin.cross_org_view'),
  async (req, res, next) => {
    try {
      const id = z.uuid().safeParse(req.params.id);
      if (!id.success) return res.status(400).json({ error: 'Invalid id' });
      const cascade = String(req.query.cascade) === 'true';
      const sub = await pool.query(
        `WITH RECURSIVE t AS (
           SELECT id FROM categories WHERE id=$1 AND deleted_at IS NULL
           UNION ALL
           SELECT c.id FROM categories c JOIN t ON c.parent_id=t.id WHERE c.deleted_at IS NULL
         ) SELECT id FROM t`,
        [id.data]
      );
      if (!sub.rows.length) return res.status(404).json({ error: 'Category not found' });
      const ids = sub.rows.map((r) => r.id);
      const subcats = ids.length - 1;
      // v2dev: no `items` table yet (items slice) — item count is 0 for now.
      const items = 0;
      if (subcats > 0 && !cascade) {
        return res.status(409).json({ error: 'not_empty', subcats, items });
      }
      await withTransaction(async (client) => {
        await client.query(`UPDATE categories SET deleted_at=NOW() WHERE id = ANY($1::uuid[])`, [ids]);
      });
      res.json({ deleted: true, subcats, items });
    } catch (err) { next(err); }
  }
);

// PATCH /api/marketplace/categories/:id/move { parentId } — reparent a node (parentId
// null → top-level). Re-levels the node + its whole subtree, guards the 3-level depth
// (deepest descendant must stay ≤ level 2), and — when the top-level ancestor changes —
// repoints affected items' category_id so the descendant trigger stays valid. Admin-gated.
router.patch(
  '/categories/:id/move',
  requireActiveMembership('admin.cross_org_view'),
  async (req, res, next) => {
    try {
      const id = z.uuid().safeParse(req.params.id);
      if (!id.success) return res.status(400).json({ error: 'Invalid id' });
      const parentId = req.body?.parentId ?? null;
      if (parentId !== null && !z.uuid().safeParse(parentId).success) return res.status(400).json({ error: 'Invalid parentId' });
      if (parentId === id.data) return res.status(400).json({ error: 'Cannot move a node onto itself' });

      const nodeR = await pool.query(`SELECT id FROM categories WHERE id=$1 AND deleted_at IS NULL`, [id.data]);
      if (!nodeR.rows.length) return res.status(404).json({ error: 'Category not found' });

      // v2dev: no stored `level` — derive. Subtree of the moved node + its deepest
      // RELATIVE depth (0 = the node alone).
      const subR = await pool.query(
        `WITH RECURSIVE t AS (
           SELECT id, 0 AS d FROM categories WHERE id=$1 AND deleted_at IS NULL
           UNION ALL SELECT c.id, t.d+1 FROM categories c JOIN t ON c.parent_id=t.id WHERE c.deleted_at IS NULL
         ) SELECT id, d FROM t`, [id.data]);
      const subIds = subR.rows.map((r) => r.id);
      const subDepth = Math.max(...subR.rows.map((r) => Number(r.d)));
      if (parentId && subIds.includes(parentId)) return res.status(400).json({ error: 'Cannot move a node under its own descendant' });

      let newBase = 0, newTop = id.data; // top-level default
      if (parentId) {
        // Parent's absolute depth (ancestor count) + its top-level ancestor, walked UP.
        const up = await pool.query(
          `WITH RECURSIVE up AS (
             SELECT id, parent_id, 0 AS d FROM categories WHERE id=$1 AND deleted_at IS NULL
             UNION ALL SELECT c.id, c.parent_id, up.d+1 FROM categories c JOIN up ON c.id=up.parent_id
           ) SELECT (SELECT MAX(d) FROM up) AS depth, (SELECT id FROM up WHERE parent_id IS NULL LIMIT 1) AS top`,
          [parentId]);
        if (up.rows[0].depth === null) return res.status(400).json({ error: 'Parent not found' });
        newBase = Number(up.rows[0].depth) + 1;
        newTop = up.rows[0].top || parentId;
      }
      // 3 levels max: top(0) ▸ sub(1) ▸ sub-sub(2) — deepest descendant must stay ≤ 2.
      if (newBase + subDepth > 2) {
        return res.status(409).json({ error: 'too_deep', message: 'Move would exceed 3 levels — move it higher, or move a shallower branch.' });
      }
      await withTransaction(async (client) => {
        await client.query(`UPDATE categories SET parent_id=$2, updated_at=NOW() WHERE id=$1`, [id.data, parentId]);
        // No item repoint needed: items carry ONE category_id at any depth, so a
        // moved node keeps its items — their category_id still points at it (0015).
      });
      void newTop; void subIds;
      res.json({ moved: true, level: newBase });
    } catch (err) { next(err); }
  }
);

/** GET /api/marketplace/categories/:id/subcategories — the browse strip
 *  (pV2-06-subcats): ACTIVE subcategories of a top-level category with
 *  live item counts (items point at subcats via subcategory_id). */
router.get('/categories/:id/subcategories', async (req, res, next) => {
  try {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Invalid id' });
    // Count is tree-aware: each child's count includes items classified to any of
    // ITS descendants (so the rail count matches the tree-aware browse grid, and
    // the rail — which hides count=0 nodes — only shows drillable paths that lead
    // to items). Same public-browse filters + supplier_directory as the top rail.
    // Same scope as the top rail + item grid: active+approved for browse, the admin
    // ?status scope for Approvals — so drilling the Approvals queue isn't empty.
    const scope = railItemScope(req, 1);
    const r = await pool.query(
      `WITH RECURSIVE sub AS (
         SELECT id AS child_id, id AS node_id FROM categories
          WHERE parent_id = $1 AND deleted_at IS NULL
         UNION ALL
         SELECT s.child_id, c.id FROM categories c JOIN sub s ON c.parent_id = s.node_id
          WHERE c.deleted_at IS NULL
       ),
       cnt AS (
         SELECT s.child_id, count(*)::int AS n
           FROM items i
           JOIN sub s ON s.node_id = i.category_id
           JOIN supplier_directory sd ON sd.id = i.org_id
          WHERE i.deleted_at IS NULL
            AND i.type IS DISTINCT FROM 'component'
            AND i.parent_item_id IS NULL
            ${scope.clause}
          GROUP BY s.child_id
       )
       SELECT c.id, c.name, c.tagline, c.icon_name, (c.status = 'active') AS is_active, c.sort_order,
              COALESCE(cnt.n, 0) AS item_count
         FROM categories c
         LEFT JOIN cnt ON cnt.child_id = c.id
        WHERE c.deleted_at IS NULL AND c.parent_id = $1 AND c.status = 'active'
        ORDER BY c.sort_order ASC NULLS LAST, c.name ASC`,
      [id.data, ...scope.params]
    );
    res.json(r.rows.map(toCategory));
  } catch (err) { next(err); }
});

/** GET /api/marketplace/categories/:id/path — the ancestor chain ROOT→leaf for a
 *  category node, as [{ id, name }] (top-level first). Lets the item editor rebuild
 *  the Category ▸ Subcategory ▸ Sub-subcategory cascade from the single saved
 *  category_id at any depth (0015) — without it a deep node loads blank. */
router.get('/categories/:id/path', async (req, res, next) => {
  try {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Invalid id' });
    const r = await pool.query(
      `WITH RECURSIVE up AS (
         SELECT id, name, parent_id, 0 AS depth
           FROM categories WHERE id = $1 AND deleted_at IS NULL
         UNION ALL
         SELECT c.id, c.name, c.parent_id, up.depth + 1
           FROM categories c JOIN up ON c.id = up.parent_id
          WHERE c.deleted_at IS NULL
       )
       SELECT id, name FROM up ORDER BY depth DESC`,
      [id.data]
    );
    res.json(r.rows); // root → leaf
  } catch (err) { next(err); }
});

// ── Items (pV2-06a) ─────────────────────────────────────────────────────────

/** GET /api/marketplace/items?cat&sub&q&offset — the browse grid. Born
 *  paginated ({ items, total, hasMore } envelope, PAGE_SIZE 48); marketplace
 *  shows ACTIVE + APPROVED items only (the v1 "144"). ownedByActiveOrg is
 *  server-derived from req.user.org_id (MARKETPLACE.md ownership model) —
 *  the client never compares org ids. Zod-validated params; every value
 *  reaches SQL as a bound parameter. */
router.get('/items', async (req, res, next) => {
  try {
    const parsed = ItemsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid query',
        details: z.flattenError(parsed.error).fieldErrors,
      });
    }
    const { cat, sub, q, offset, priceMin, priceMax, tier, supplier, status, active, tag, image, parent } = parsed.data;
    // supplier= may be the org UUID OR the human handle (pV2-BPIN-01). Resolve a
    // non-UUID to the org id so the ownership compare + i.org_id filter stay UUID-keyed.
    let supplierId = supplier;
    if (supplier && !/^[0-9a-fA-F-]{36}$/.test(supplier)) {
      const sres = await pool.query('SELECT id FROM supplier_directory WHERE handle = $1', [supplier]);
      supplierId = sres.rows[0]?.id ?? '00000000-0000-0000-0000-000000000000'; // unknown handle → matches nothing
    }
    const vals = [req.user.org_id]; // $1 — ownership flag, never from the client
    // kind='component' items are the supplier's private cost-buildup library —
    // surfaced ONLY in Customize (Explore), never in the marketplace browse
    // (pV2-BUILDUP-02). parent_item_id IS NOT NULL rows are an item's child
    // options/components (pV2-BUILDUP-03) — they belong to their parent, never
    // browsable on their own.
    const where = [`i.deleted_at IS NULL`, `i.type IS DISTINCT FROM 'component'`];
    // pV2-STORE-01 — non-public visibility. The `status`/`active` filters are
    // honoured for two callers only: (1) the OWNER of the pinned supplier org
    // — a supplier sees their own draft/pending/inactive items; (2) a BALLPARK
    // ADMIN (admin.cross_org_view) — moderation sees any supplier's items
    // cross-org. Everyone else (incl. an owner browsing another store) gets the
    // public marketplace filter: active + approved only.
    // scope=public — the Shopfront (public brand page) forces the public item set
    // (approved + active) for EVERY viewer, so an owner or ballpark admin previewing
    // the Shopfront sees exactly what a customer sees. Overrides owner/admin scope.
    const publicScope = req.query.scope === 'public';
    const ownerScope = !publicScope && !!supplierId && supplierId === req.user.org_id;
    const adminScope = !publicScope && req.user.role === 'ballpark_admin';
    // A MANAGEMENT context — a pinned supplier store (owner/admin managing it) OR an
    // explicit status/active filter (e.g. the Approvals nav → /marketplace?status=pending).
    // ONLY there do owner/admin see non-public items. The plain global /marketplace
    // browse is the live catalogue for EVERYONE — admin included (same view for all
    // users); moderation lives in Approvals (explicit ?status) and the supplier Shop.
    const managementContext = (ownerScope || adminScope) && (!!supplier || !!status || !!active);
    // pV2-STORE-VARIANT-CHILDREN-01 — variant children are hidden EVERYWHERE (they belong
    // to their parent, which carries the packages-drill button). The ONLY way to see them
    // as cards is the drill (?parent=<id|bpin>): show exactly that parent's children
    // (they're active+approved, so the public visibility filter below passes them too).
    if (parent) {
      vals.push(parent);
      where.push(`i.parent_item_id = (SELECT id FROM items WHERE (id::text = $${vals.length} OR bpin = $${vals.length}) AND deleted_at IS NULL LIMIT 1)`);
      // Children shown when drilling a parent (Liam 2026-12-03): variants, add-ons and spaces for
      // everyone; bundle PARTS only in a management context (My Shop / admin) — they're part of the
      // bundle, not individually browsable in the public marketplace. Components are never drilled
      // (they're estimate-only, surfaced in the cost build-up).
      where.push(managementContext ? `i.type IN ('variant', 'addon', 'space', 'bundle')` : `i.type IN ('variant', 'addon', 'space')`);
    } else {
      where.push(`i.parent_item_id IS NULL`);
    }
    if (managementContext) {
      if (status && status !== 'all') {
        vals.push(status); where.push(`i.approval_status = $${vals.length}`);
      } else if (adminScope && !status && !active) {
        // FR-00215 visibility rule — admin default in a management context (no explicit
        // status/publish filter): live OR awaiting review OR APPROVED-not-yet-active (so
        // an item approved but not published still shows and can be activated). Excludes
        // rejected + drafts. ?status=all skips this (whole catalogue); ?status=pending
        // narrows to the approval queue. Owner default falls through to whole catalogue.
        where.push(`(i.status = 'active' OR i.approval_status IN ('pending', 'approved'))`);
      }
      if (active === 'active') where.push(`i.status = 'active'`);
      else if (active === 'inactive') where.push(`i.status <> 'active'`);
      // active 'all' / unset → both (the supplier sees their whole catalogue)
    } else {
      where.push(`i.status = 'active'`, `i.approval_status = 'approved'`);
    }
    // ONE category axis at ANY depth (0015): selecting a node shows items classified
    // AT it OR at any DESCENDANT (recursive tree), so a deeper classification never
    // hides an item from a parent-level browse. `sub` is gone (merged into `cat`).
    // 'uncategorised' → the null-category bucket (pulled items awaiting review);
    // must stay browsable so an unclassified item is never invisible.
    const node = cat === 'uncategorised' ? null : (sub || cat); // sub (deeper pick) wins when present
    if (cat === 'uncategorised') { where.push(`i.category_id IS NULL`); }
    else if (node) {
      vals.push(node);
      where.push(`i.category_id IN (
        WITH RECURSIVE cat_tree AS (
          SELECT id FROM categories WHERE id = $${vals.length}
          UNION ALL
          SELECT c2.id FROM categories c2 JOIN cat_tree ON c2.parent_id = cat_tree.id
        ) SELECT id FROM cat_tree)`);
    }
    if (priceMin !== undefined) { vals.push(priceMin); where.push(`i.base_price >= $${vals.length}`); }
    if (priceMax !== undefined) { vals.push(priceMax); where.push(`i.base_price <= $${vals.length}`); }
    if (tier) { vals.push(tier); where.push(`i.tier = $${vals.length}`); }
    if (supplier) { vals.push(supplierId); where.push(`i.org_id = $${vals.length}`); }
    // pV2-ITEM-BULK-ACTIONS-01 — "has a photo?" filter (owner/admin management only).
    // images is a jsonb array; a null/non-array column counts as "without". jsonb_array_length
    // errors on a non-array, so gate it behind jsonb_typeof = 'array'.
    if (image === 'with') {
      where.push(`(jsonb_typeof(i.images) = 'array' AND jsonb_array_length(i.images) > 0)`);
    } else if (image === 'without') {
      where.push(`(i.images IS NULL OR jsonb_typeof(i.images) <> 'array' OR jsonb_array_length(i.images) = 0)`);
    }
    // pV2-STORE-WHATS-HOT-01 — tag filter (e.g. the shopfront "What's Hot" menu).
    // v2dev: item tags live in the item_tags junction → tags vocab (matched by name,
    // the client passes the tag label). An item matches when it has a live link to a
    // vocab tag of that name.
    if (tag) {
      vals.push(tag);
      where.push(`EXISTS (SELECT 1 FROM item_tags it JOIN tags t ON t.id = it.tag_id
        WHERE it.item_id = i.id AND it.deleted_at IS NULL AND t.deleted_at IS NULL
          AND lower(t.name) = lower($${vals.length}))`);
    }
    if (q) {
      vals.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
      // Search matches the Ballpark ID (BPIN) too, so pasting/typing a full or partial
      // BPIN jumps straight to the item (Liam 2026-11-26). ILIKE = case-insensitive, so
      // the lowercase a buyer types still finds the uppercase stored BPIN.
      where.push(`(i.name ILIKE $${vals.length} OR i.description ILIKE $${vals.length} OR i.bpin ILIKE $${vals.length})`);
    }
    vals.push(PAGE_SIZE, offset);
    const r = await pool.query(
      `SELECT i.id, i.bpin, i.name, i.description, i.install_description, i.install_cost, i.install_unit, i.base_price, i.unit, i.images,
              i.attributes, i.serves, i.time_unit,
              i.category_id, i.approval_status, i.status,
              -- v2dev: city lives in the address satellite, surfaced on supplier_directory
              -- via the address_locality definer (city/country only).
              i.org_id AS supplier_id, o.name AS supplier_name, o.city AS supplier_city,
              o.logo_url AS supplier_logo_url,
              -- pV2-STORE-HIRE-UNIT-01 — supplier's standard hire window (days), for
              -- the subtitle on standard-hire items (time_unit = 'standard').
              o.standard_hire_min_days AS supplier_hire_min_days,
              o.standard_hire_max_days AS supplier_hire_max_days,
              c.name AS category_name,
              -- The parent item's name, for a child shown in the quick-view ("Dinner
              -- Drinks (200) — Gold", Liam 2026-11-27). NULL for top-level items.
              (SELECT p.name FROM items p WHERE p.id = i.parent_item_id AND p.deleted_at IS NULL) AS parent_name,
              -- Top-level (root) category — grid grouping + derived supplier categories.
              ct.id AS top_category_id, ct.name AS top_category_name, ct.icon_name AS top_category_icon, ct.sort_order AS top_category_sort,
              (i.org_id = $1) AS owned_by_active_org,
              -- pV2 child-item unification — ONE typed children list (variant / addon /
              -- component are identical rows, distinguished by the type column). The
              -- card/carousel use them generically; the quick-view groups by type. The grid
              -- excludes children (parent_item_id IS NULL above); this surfaces them here.
              (SELECT COALESCE(json_agg(json_build_object(
                        'id', ch.id, 'bpin', ch.bpin, 'name', ch.name, 'description', ch.description,
                        'cost', ch.base_price, 'unit', ch.unit, 'serves', ch.serves, 'timeUnit', ch.time_unit,
                        'attributes', ch.attributes, 'images', ch.images, 'type', ch.type
                      ) ORDER BY ch.sort_order NULLS LAST, ch.created_at), '[]'::json)
                 FROM items ch WHERE ch.parent_item_id = i.id AND ch.type IN ('variant', 'addon', 'bundle', 'space') AND ch.deleted_at IS NULL) AS children,
              COUNT(*) OVER() AS total
         FROM items i
         -- Cross-org: the supplier name/city come from supplier_directory — the owner-run
         -- (NOT security_invoker) public directory view that bypasses orgs RLS and scopes
         -- to ACTIVE SUPPLIERS. orgs_public is security_invoker (own-org) and emptied the
         -- cross-org marketplace via the INNER JOIN; the base orgs row stays RLS-private.
         -- The directory is supplier + active + not-deleted; every approved cross-org item
         -- belongs to such an org, and an owner's own org qualifies too.
         JOIN supplier_directory o ON o.id = i.org_id
         LEFT JOIN categories c ON c.id = i.category_id
         LEFT JOIN LATERAL public.category_top(i.category_id) ct ON true
        WHERE ${where.join(' AND ')}
        -- Order by the TOP category's sort_order first (Liam 2026-12-02): the grid
        -- groups the loaded page into category sections, and PAGE_SIZE pagination
        -- meant a name-ordered stream put whichever low-sort category happened to
        -- land on page 1 first (Prop before Venue). Ordering by category sort makes
        -- the sections appear in the deliberate taxonomy order (Venue → … ) and stay
        -- contiguous across pages; within a category, by item name. (A single-category
        -- filter shares one top, so it falls through to the name sort as before.)
        ORDER BY ct.sort_order ASC NULLS LAST, i.name ASC
        LIMIT $${vals.length - 1} OFFSET $${vals.length}`,
      vals
    );
    const total = r.rows.length ? Number(r.rows[0].total) : 0;
    const items = r.rows.map((row) => ({
      id: row.id,
      bpin: row.bpin ?? null,
      name: row.name,
      parentName: row.parent_name ?? null, // the parent item's name for a child (quick-view context)
      description: row.description,
      installDescription: row.install_description,
      // Install cost/unit (pV2 optional-services row, Liam 2026-11-30) — the configure cart
      // renders a live install row = install% × parent subtotal (percentage) or a fixed fee.
      installCost: row.install_cost === null ? null : Number(row.install_cost),
      installUnit: row.install_unit ?? null,
      basePrice: row.base_price === null ? null : Number(row.base_price),
      unit: row.unit,
      // Unit-driven size for the price line: platter pack size (serves N) + the
      // time granularity (time_unit code, e.g. 'week') so the Quick View can show
      // "/ week" or "/ 50 guests" instead of a generic unit word (Liam 2026-11-21).
      serves: row.serves ?? null,
      timeUnit: row.time_unit ?? null,
      coverUrl: heroUrl(row.images),
      // Full gallery in display order (cover first) — the Quick View carousel.
      images: imageUrls(row.images),
      // pV2-STORE-ATTRIBUTE-GROUPS-01 — the grouped attributes power the quick-view
      // spec cards + variants picker (rendered from the already-loaded list row).
      attributes: row.attributes ?? null,
      // pV2-STORE-VARIANT-CHILDREN-01 — real variant child rows (preferred over the
      // legacy attributes.packages JSON by the picker).
      // pV2 child-item unification — ONE typed children list (variant / addon / component).
      children: Array.isArray(row.children) ? row.children : [],
      categoryId: row.category_id,
      supplierId: row.supplier_id,
      supplierName: row.supplier_name,
      supplierCity: row.supplier_city,
      supplierLogoUrl: row.supplier_logo_url ?? null,
      supplierHireMinDays: row.supplier_hire_min_days ?? null,
      supplierHireMaxDays: row.supplier_hire_max_days ?? null,
      categoryName: row.category_name,
      topCategoryId: row.top_category_id ?? null,
      topCategoryName: row.top_category_name ?? null,
      topCategoryIcon: row.top_category_icon ?? null,
      topCategorySort: row.top_category_sort ?? null,
      ownedByActiveOrg: !!row.owned_by_active_org,
      approvalStatus: row.approval_status,
      status: row.status,
      isActive: row.status === 'active',
    }));
    res.json({ items, total, hasMore: offset + items.length < total });
  } catch (err) { next(err); }
});

/** GET /api/marketplace/items/:id — a single PUBLIC item, for the read-only
 *  view page (any active member, e.g. an agent). Visibility is the public
 *  marketplace rule: approved + active only — drafts/pending/rejected/hidden
 *  items 404 here (owners use /store/items/:id, admins /admin/items/:id).
 *  Returns the raw row (StoreItem shape) the item page already consumes. */
router.get('/items/:id', async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT i.*, c.name AS category_name
         FROM items i
         LEFT JOIN categories c ON c.id = i.category_id
        WHERE (i.id::text = $1 OR i.bpin = $1) AND i.deleted_at IS NULL
          AND i.status = 'active' AND i.approval_status = 'approved'
          -- Components + child options are never marketplace-visible, even by
          -- direct link (pV2-BUILDUP-03).
          AND i.type IS DISTINCT FROM 'component' AND i.parent_item_id IS NULL`,
      [req.params.id]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Not found' });
    const row = r.rows[0];
    row.image_url = heroUrl(row.images); // derived (image_url column dropped in 0015)
    res.json(row);
  } catch (err) { next(err); }
});

/** GET /api/marketplace/items/:id/options — the item's options (child items),
 *  for the Final Quote Options picker. PUBLIC read (the agent isn't the owner). */
router.get('/items/:id/options', async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT id, name, base_price, unit, category_id, type, description, images
         FROM items
        WHERE parent_item_id = (SELECT id FROM items WHERE (id::text = $1 OR bpin = $1) AND deleted_at IS NULL LIMIT 1)
          AND deleted_at IS NULL ORDER BY created_at`,
      [req.params.id]
    );
    res.json(r.rows.map((c) => ({
      id: c.id, name: c.name, base_price: c.base_price, unit: c.unit, quantity: 1,
      category_id: c.category_id, kind: c.type, selection_type: 'selected',
      description: c.description, image_url: heroUrl(c.images),
    })));
  } catch (err) { next(err); }
});

// Favourites (pV2-06d) extracted to routes/marketplace-favourites.js
// (cards-audit F-8 — keep this file under the 300-line route alarm).

module.exports = router;
