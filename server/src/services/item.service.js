const pool = require('../db/pool');
const { withTransaction } = require('../db/with-transaction');

// v2dev item model (0015): ONE category_id at any depth (no subcategory_id);
// two lifecycle axes — status (new/active/retired) + approval_status; `type`
// (was `kind`) variant/addon/component dormant; media = images jsonb (the legacy
// image_url column is GONE → derived from the hero image on read). Public-live =
// status='active' AND approval_status='approved' (RLS enforces it too).

/** First entry with is_hero, else images[0]; null when empty. The read paths
 *  attach this as `image_url` so existing card/detail surfaces keep rendering
 *  the primary image without the dropped column. */
function heroFromImages(images) {
  if (!Array.isArray(images) || images.length === 0) return null;
  const hero = images.find((i) => i && i.is_hero);
  const pick = hero || images[0];
  return pick && pick.url ? pick.url : null;
}

/** Attach the derived `image_url` (hero) so rows read like the old shape. */
function withHero(row) {
  if (!row) return row;
  row.image_url = heroFromImages(row.images);
  return row;
}

async function getAll(orgId, categoryId, _tag) {
  // Public marketplace browse. One home category_id at any depth: selecting a
  // category shows items classified AT it OR at any DESCENDANT (recursive tree) —
  // this replaces the old category_id/subcategory_id two-column filter. RLS gates
  // visibility; the explicit status/approval filter keeps the browse to live items.
  let query = `
    SELECT i.*,
      c.name AS category_name,
      o.name AS supplier_name,
      o.cover_image_url AS supplier_cover_url,
      o.image_display   AS supplier_image_display,
      '{}'::uuid[] AS tag_ids
    FROM items i
    LEFT JOIN categories c ON i.category_id = c.id
    LEFT JOIN orgs o ON i.org_id = o.id
    WHERE i.status = 'active' AND i.approval_status = 'approved' AND i.deleted_at IS NULL
      AND i.type IS DISTINCT FROM 'component'
      AND i.parent_item_id IS NULL
  `;
  const params = [];
  if (orgId) { params.push(orgId); query += ` AND i.org_id = $${params.length}`; }
  if (categoryId) {
    params.push(categoryId);
    query += ` AND i.category_id IN (
      WITH RECURSIVE cat_tree AS (
        SELECT id FROM categories WHERE id = $${params.length}
        UNION ALL
        SELECT c2.id FROM categories c2 JOIN cat_tree ON c2.parent_id = cat_tree.id
      ) SELECT id FROM cat_tree)`;
  }
  // (tag filter returns with the tags sub-slice — item_tags junction now exists but
  // tag discovery/filtering is wired in Stage 'tags'. `_tag` is a no-op for now.)
  query += ' ORDER BY i.created_at DESC';
  const result = await pool.query(query, params);
  return result.rows.map(withHero);
}

async function countsByCategory() {
  // Count live items per home category, then roll each count up through EVERY
  // ancestor (one category_id at any depth → a deep item contributes to all of
  // its ancestors, derived from the tree, not a single parent hop).
  const result = await pool.query(
    `WITH live AS (
       SELECT category_id, COUNT(*)::int AS count
       FROM items
       WHERE status = 'active' AND approval_status = 'approved' AND deleted_at IS NULL
         AND category_id IS NOT NULL
         AND type IS DISTINCT FROM 'component'
         AND parent_item_id IS NULL
       GROUP BY category_id
     ),
     rollup AS (
       SELECT l.count, a.id AS ancestor_id
       FROM live l
       CROSS JOIN LATERAL (
         WITH RECURSIVE up AS (
           SELECT id, parent_id FROM categories WHERE id = l.category_id
           UNION ALL
           SELECT c.id, c.parent_id FROM categories c JOIN up ON c.id = up.parent_id
         ) SELECT id FROM up
       ) a
     )
     SELECT ancestor_id AS category_id, SUM(count)::int AS count
     FROM rollup GROUP BY ancestor_id`
  );
  const map = {};
  let total = 0;
  const liveTotal = await pool.query(
    `SELECT COUNT(*)::int AS n FROM items
      WHERE status = 'active' AND approval_status = 'approved' AND deleted_at IS NULL
        AND category_id IS NOT NULL AND type IS DISTINCT FROM 'component' AND parent_item_id IS NULL`
  );
  total = liveTotal.rows[0]?.n ?? 0;
  for (const r of result.rows) map[r.category_id] = r.count;
  return { counts: map, total };
}

async function getTagsByCategory(_categoryId) {
  // Tag discovery returns with the tags sub-slice (item_tags + tags now exist in
  // 0015; the read/aggregate wiring lands in that stage). Empty for now.
  return [];
}

async function getById(id) {
  const result = await pool.query(
    `SELECT i.*,
      c.name AS category_name,
      o.name AS supplier_name,
      o.cover_image_url AS supplier_cover_url,
      o.image_display   AS supplier_image_display
     FROM items i
     LEFT JOIN categories c ON i.category_id = c.id
     LEFT JOIN orgs o ON i.org_id = o.id
     WHERE (i.id::text = $1 OR i.bpin = $1)`,
    [id]
  );
  const item = withHero(result.rows[0] || null);
  if (!item) return null;
  // Item tags (item_tags → tags vocab). `tags` is the name list the editor binds;
  // `item_tags` carries id/dimension for richer display.
  const tagRows = await pool.query(
    `SELECT t.id AS tag_id, t.name, t.dimension
       FROM public.item_tags it JOIN public.tags t ON t.id = it.tag_id
      WHERE it.item_id = $1 AND it.deleted_at IS NULL AND t.deleted_at IS NULL
      ORDER BY t.name`,
    [item.id] // resolved UUID — the param may be a BPIN
  );
  item.tags = tagRows.rows.map((r) => r.name);
  item.item_tags = tagRows.rows.map((r) => ({ tag_id: r.tag_id, dimension: r.dimension, label: r.name }));
  return item;
}

/** Reconcile an item's tag links to the submitted tag NAMES. Tags are an
 *  admin-curated vocabulary (suppliers can't create them — RLS), so each name is
 *  resolved to an EXISTING vocab tag; unknown names are ignored. Missing links are
 *  inserted (reviving a soft-deleted row), removed ones soft-deleted. Returns the
 *  resolved tag names now on the item; `undefined` input leaves links untouched. */
async function syncItemTags(itemId, tagNames) {
  if (tagNames === undefined) return undefined;
  const names = [...new Set((Array.isArray(tagNames) ? tagNames : [])
    .map((s) => String(s).trim()).filter(Boolean))];
  const vocab = names.length
    ? (await pool.query(
        `SELECT id, name FROM public.tags WHERE deleted_at IS NULL AND lower(name) = ANY($1)`,
        [names.map((n) => n.toLowerCase())])).rows
    : [];
  const wantIds = vocab.map((v) => v.id);
  const wantSet = new Set(wantIds);
  const cur = (await pool.query(
    `SELECT tag_id FROM public.item_tags WHERE item_id = $1 AND deleted_at IS NULL`,
    [itemId])).rows.map((r) => r.tag_id);
  const curSet = new Set(cur);
  for (const tagId of wantIds) {
    if (!curSet.has(tagId)) {
      await pool.query(
        `INSERT INTO public.item_tags (item_id, tag_id) VALUES ($1, $2)
         ON CONFLICT (item_id, tag_id) DO UPDATE SET deleted_at = NULL`,
        [itemId, tagId]
      );
    }
  }
  for (const tagId of cur) {
    if (!wantSet.has(tagId)) {
      await pool.query(
        `UPDATE public.item_tags SET deleted_at = NOW()
          WHERE item_id = $1 AND tag_id = $2 AND deleted_at IS NULL`,
        [itemId, tagId]
      );
    }
  }
  return vocab.map((v) => v.name);
}

// Columns a create accepts. `size` is descriptive → lands in attributes, not a column.
async function create(data) {
  const {
    org_id, category_id, name, description,
    unit, serves, time_unit, base_price, install_cost,
    lead_time_days, tier,
    image_display,
    derived_from_id, parent_item_id, attributes, images,
    // two lifecycle axes; create defaults status='new' (not live until approved + activated).
    approval_status, status,
    install_description, currency, install_unit,
    external_url,
    // item type — 'variant'/'addon'/'component' for child rows; null for normal.
    type,
  } = data;
  const result = await pool.query(
    `INSERT INTO items
      (org_id, category_id, name, description,
       unit, serves, time_unit, base_price, install_cost,
       lead_time_days, tier,
       image_display,
       derived_from_id, parent_item_id, attributes, images,
       approval_status, status,
       install_description, install_unit, type, external_url, currency)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,
       COALESCE($23, (SELECT default_currency FROM orgs WHERE id = $1)))
     RETURNING *`,
    [org_id, category_id || null, name, description,
     unit, serves ?? null, time_unit || null, base_price, install_cost ?? null,
     lead_time_days ?? null, tier ?? null,
     image_display || 'cover',
     derived_from_id || null, parent_item_id || null, attributes || {},
     JSON.stringify(images || []),
     approval_status ?? 'draft', status ?? 'new',
     install_description ?? null, install_unit ?? null, type ?? null, external_url ?? null,
     currency ?? null]
  );
  return withHero(result.rows[0]);
}

// Whitelist of caller-updatable columns (order irrelevant). `null` is meaningful
// (clears an optional FK); an omitted key leaves the column alone.
const UPDATABLE_COLS = [
  'org_id', 'category_id', 'name', 'description',
  'unit', 'serves', 'time_unit', 'base_price', 'install_cost',
  'lead_time_days', 'tier',
  'image_display',
  'derived_from_id', 'parent_item_id', 'attributes', 'images',
  'install_description', 'currency', 'install_unit', 'external_url',
  // status — new/active/retired (publish/hide lifecycle, distinct from deleted_at).
  'status',
  // draft/submit/approve flow (callers gate which values they allow).
  'approval_status',
];

async function update(id, data) {
  const payload = { ...data };
  const sets = [];
  const params = [];
  for (const col of UPDATABLE_COLS) {
    if (Object.prototype.hasOwnProperty.call(payload, col)) {
      // JSONB columns need a JSON string through pg's parameter binding.
      const value = (col === 'images' || col === 'attributes')
        ? (payload[col] != null ? JSON.stringify(payload[col]) : payload[col])
        : payload[col];
      params.push(value);
      sets.push(`${col} = $${params.length}`);
    }
  }
  if (sets.length === 0) return getById(id);
  sets.push('updated_at = NOW()');
  params.push(id);
  const idParam = `$${params.length}`;
  // pV2-STORE-CHILD-LIFECYCLE-01 — the offering's children (variants/add-ons) mirror
  // their parent: when a TOP-LEVEL item's lifecycle changes, cascade it to them so
  // they go live/hidden exactly with the parent (Liam 2026-11-26). Cascade ONLY the
  // axis that changed — approval_status writes need the svc_moderate GUC (admin
  // moderation), status does not (owner activate); writing the un-permitted column
  // would be denied by the column-scoped RLS escape. EXCLUDES type='component' — the
  // cost build-up lines are internal estimates, never marketplace-visible and never
  // part of approval (Liam 2026-11-26); they stay as saveComponents wrote them.
  // ATOMIC: one data-modifying CTE — the parent UPDATE and the child cascade commit
  // together on the SAME pinned client (so moderation's svc_moderate GUC covers both,
  // and a cascade failure can't leave an approved parent with stale children). The
  // `p.parent_item_id IS NULL` join keeps the cascade to top-level parents only, so
  // editing a child writes nothing to siblings.
  const cascadeAxes = [];
  if (Object.prototype.hasOwnProperty.call(data, 'status')) cascadeAxes.push('status = p.status');
  if (Object.prototype.hasOwnProperty.call(data, 'approval_status')) cascadeAxes.push('approval_status = p.approval_status');
  const sql = cascadeAxes.length
    ? `WITH p AS (
         UPDATE items SET ${sets.join(', ')} WHERE id = ${idParam} RETURNING *
       ), c AS (
         UPDATE items ch SET ${cascadeAxes.join(', ')}, updated_at = NOW()
           FROM p
          WHERE ch.parent_item_id = p.id
            AND p.parent_item_id IS NULL
            AND ch.deleted_at IS NULL
            AND ch.type IS DISTINCT FROM 'component'
       )
       SELECT * FROM p`
    : `UPDATE items SET ${sets.join(', ')} WHERE id = ${idParam} RETURNING *`;
  const result = await pool.query(sql, params);
  return withHero(result.rows[0] || null);
}

// Soft-delete: parent-only; cascade to this item's child rows (type='component'/
// variant, parent_item_id = this item). Library copies (parent_item_id NULL) untouched.
async function softDelete(id) {
  const result = await pool.query(
    'UPDATE items SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING *', [id]
  );
  if (result.rows[0]) {
    await pool.query(
      'UPDATE items SET deleted_at = NOW() WHERE parent_item_id = $1 AND deleted_at IS NULL', [id]
    );
  }
  return withHero(result.rows[0] || null);
}

// Duplicate an item: clones the row (images[] is jsonb, copies inline). The copy
// lands status='new' (hidden) + approval_status='draft' so the owner reviews before
// publishing. Via withTransaction (RLS pool) so the owner INSERTs their own copy.
async function duplicate(id) {
  return withTransaction(async (client) => {
    const ins = await client.query(
      `INSERT INTO items
         (org_id, category_id, name, description,
          unit, serves, time_unit, base_price, install_cost,
          lead_time_days, tier,
          image_display,
          derived_from_id, parent_item_id, attributes, images, status,
          approval_status,
          install_description, install_unit, type, external_url, currency)
       SELECT
          org_id, category_id, name || ' (copy)', description,
          unit, serves, time_unit, base_price, install_cost,
          lead_time_days, tier,
          image_display,
          derived_from_id, parent_item_id, attributes, images, 'new',
          'draft',
          install_description, install_unit, type, external_url, currency
       FROM items
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING *`,
      [id]
    );
    const copy = withHero(ins.rows[0]);
    if (!copy) return null;

    // DEEP-COPY the child rows (variants / add-ons / components) under the new copy, so a
    // duplicate is WHOLE — not a shell with an empty option list (Liam 2026-11-27). Children
    // land hidden (new/draft) like the parent; new BPIN each; sort_order preserved.
    // derived_from_id = the original child → lineage AND the old→new map for the tag copy.
    const kids = await client.query(
      `INSERT INTO items
         (org_id, parent_item_id, category_id, name, description,
          unit, serves, time_unit, base_price, install_cost,
          lead_time_days, tier, image_display,
          derived_from_id, attributes, images, status, approval_status,
          install_description, install_unit, type, external_url, currency, sort_order)
       SELECT
          org_id, $2, category_id, name, description,
          unit, serves, time_unit, base_price, install_cost,
          lead_time_days, tier, image_display,
          id, attributes, images, 'new', 'draft',
          install_description, install_unit, type, external_url, currency, sort_order
       FROM items WHERE parent_item_id = $1 AND deleted_at IS NULL
       RETURNING id, derived_from_id AS old_id`,
      [id, copy.id]
    );

    // Carry COLLECTION memberships (dimension='collection') from each original — the
    // parent and each child — to its copy, so the duplicate stays in the same
    // collections. What's Hot / merchandising is deliberately NOT copied.
    const idMap = new Map([[id, copy.id]]);
    for (const row of kids.rows) idMap.set(row.old_id, row.id);
    for (const [oldId, newId] of idMap) {
      await client.query(
        `INSERT INTO item_tags (item_id, tag_id)
         SELECT $2, it.tag_id FROM item_tags it
           JOIN tags t ON t.id = it.tag_id AND t.dimension = 'collection' AND t.deleted_at IS NULL
          WHERE it.item_id = $1 AND it.deleted_at IS NULL
         ON CONFLICT (item_id, tag_id) DO UPDATE SET deleted_at = NULL`,
        [oldId, newId]
      );
      // Carry Related-items links (item_related_tags) too — the sibling concept to collections
      // (pV2-ADDONS-02) — so a duplicate keeps offering the same related complements.
      await client.query(
        `INSERT INTO item_related_tags (item_id, tag_id)
         SELECT $2, rt.tag_id FROM item_related_tags rt
           JOIN tags t ON t.id = rt.tag_id AND t.dimension = 'collection' AND t.deleted_at IS NULL
          WHERE rt.item_id = $1 AND rt.deleted_at IS NULL
         ON CONFLICT (item_id, tag_id) DO UPDATE SET deleted_at = NULL`,
        [oldId, newId]
      );
    }
    return copy;
  });
}

// ── pV2-BUILDUP-03 — item composition (SHELVED; columns dormant) ──────────────
// An item's buildup is CHILD items (parent_item_id = this item, type='component').
const toItemComponent = (c) => ({
  id: c.id, name: c.name, base_price: c.base_price, unit: c.unit,
  quantity: c.quantity == null ? 1 : Number(c.quantity), category_id: c.category_id, kind: c.type,
  selection_type: 'selected', description: c.description, image_url: heroFromImages(c.images),
});

async function listComponents(orgId, itemId) {
  const own = await pool.query(
    // Seed the estimate margin from the SUPPLIER PROFILE default (orgs.default_
    // margin_pct); null falls back to the client's 20% floor. Items have no
    // per-item margin, so marginPct stays null (the org default drives it).
    `SELECT i.id, i.name, i.description, i.install_description, o.default_margin_pct
       FROM items i JOIN orgs o ON o.id = i.org_id
      WHERE (i.id::text = $1 OR i.bpin = $1) AND i.org_id = $2 AND i.deleted_at IS NULL`,
    [itemId, orgId]
  );
  if (!own.rows.length) return null;
  const r = await pool.query(
    // COMPONENTS ONLY (Liam 2026-12-03): the cost build-up must never touch an item's bundle parts
    // (type='bundle'), add-ons (type='addon'), variants or spaces — loading them here, then saving,
    // converted them to components + deleted the rest, corrupting the bundle (pV2-BUILDUP-03).
    `SELECT id, name, base_price, unit, quantity, category_id, type, description, images
       FROM items WHERE parent_item_id = $1 AND type = 'component' AND deleted_at IS NULL ORDER BY created_at`,
    [own.rows[0].id] // resolved UUID — itemId may be a BPIN
  );
  return {
    components: r.rows.map(toItemComponent),
    parentName: own.rows[0].name,
    parentDescription: own.rows[0].description,
    parentServices: own.rows[0].install_description,
    marginPct: null,
    defaultMarginPct: own.rows[0].default_margin_pct == null ? null : Number(own.rows[0].default_margin_pct),
  };
}

async function saveComponents(orgId, itemId, components, parentName, parentDescription, parentServices) {
  const list = Array.isArray(components) ? components : [];
  return withTransaction(async (client) => {
    const own = await client.query(
      `SELECT id FROM items WHERE (id::text = $1 OR bpin = $1) AND org_id = $2 AND deleted_at IS NULL`, [itemId, orgId]
    );
    if (!own.rows.length) return null;
    const realId = own.rows[0].id; // itemId may be a BPIN — use the resolved UUID below
    // COMPONENTS ONLY (Liam 2026-12-03): reconcile just the build-up's own type='component' children.
    // Before this, the build-up save deleted/retyped an item's bundle parts, add-ons, variants and
    // spaces — corrupting bundles (their parts became components, hidden from the marketplace).
    const existing = await client.query(
      `SELECT id FROM items WHERE parent_item_id = $1 AND type = 'component' AND deleted_at IS NULL`, [realId]
    );
    const keep = new Set(list.filter((c) => c.id).map((c) => c.id));
    for (const row of existing.rows) {
      if (!keep.has(row.id)) await client.query(`UPDATE items SET deleted_at = NOW() WHERE id = $1`, [row.id]);
    }
    for (const c of list) {
      const nm = String(c.name || '').trim();
      if (!nm) continue;
      const cost = c.cost == null ? null : Number(c.cost);
      const qty = c.quantity == null ? null : Number(c.quantity);
      const img = c.image ? JSON.stringify([{ url: c.image, is_hero: true, sort_order: 0 }]) : '[]';
      if (c.id && keep.has(c.id)) {
        await client.query(
          `UPDATE items SET name=$2, base_price=$3, unit=$4, category_id=$5, type=$6, description=$7, images=$8::jsonb, quantity=$10
            WHERE id=$1 AND parent_item_id=$9 AND type='component'`,
          [c.id, nm, cost, c.unit || null, c.categoryId || null, 'component', c.description || null, img, realId, qty]
        );
      } else {
        await client.query(
          `INSERT INTO items (org_id, parent_item_id, category_id, name, description, unit, base_price, quantity, type, images, status, approval_status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'component', $9::jsonb, 'active', 'approved')`,
          [orgId, realId, c.categoryId || null, nm, c.description || null, c.unit || null, cost, qty, img]
        );
      }
      // Clone-up to the library (INSERT-ONLY, deduped by name).
      const exists = await client.query(
        `SELECT 1 FROM items WHERE org_id=$1 AND type='component' AND parent_item_id IS NULL AND deleted_at IS NULL AND lower(name)=lower($2) LIMIT 1`,
        [orgId, nm]
      );
      if (!exists.rows.length) {
        await client.query(
          `INSERT INTO items (org_id, category_id, name, description, unit, base_price, type, images, status, approval_status)
           VALUES ($1, $2, $3, $4, $5, $6, 'component', $7::jsonb, 'active', 'approved')`,
          [orgId, c.categoryId || null, nm, c.description || null, c.unit || null, cost, img]
        );
      }
    }
    // Use realId (the BPIN-resolved UUID) — itemId may be a BPIN (pV2-BPIN-01) and
    // these columns are uuid-typed (a raw BPIN uuid-cast-fails: the save-didn't-save bug).
    if (typeof parentName === 'string' && parentName.trim())
      await client.query(`UPDATE items SET name=$2 WHERE id=$1 AND org_id=$3`, [realId, parentName.trim(), orgId]);
    if (parentDescription !== undefined)
      await client.query(`UPDATE items SET description=$2 WHERE id=$1 AND org_id=$3`, [realId, parentDescription || null, orgId]);
    if (parentServices !== undefined)
      await client.query(`UPDATE items SET install_description=$2 WHERE id=$1 AND org_id=$3`, [realId, parentServices || null, orgId]);
    const rows = await client.query(
      `SELECT id, name, base_price, unit, category_id, type, description, images
         FROM items WHERE parent_item_id=$1 AND deleted_at IS NULL ORDER BY created_at`, [realId]
    );
    return rows.rows.map(toItemComponent);
  });
}

// pV2-STORE-VARIANT-CHILDREN-01 — variants are real CHILD items (type='variant',
// parent_item_id = base). They're hidden from the marketplace (the grid requires
// parent_item_id IS NULL) and surfaced only via their base. Each owns its BPIN,
// gallery and price. Reconciles the base's variant children against the submitted
// list: update matched (by id), insert new, soft-delete removed. Scoped to
// type='variant' so it never touches cost components.
// pV2-STORE-VARIANT-CHILDREN-01 / pV2-ADDONS-01 — ONE engine for owned child items by
// `type`. Variants (`type='variant'`) and add-ons (`type='addon'`) are the SAME reconcile,
// sort_order and category-inherit — only the type differs (Liam 2026-11-25: "add-ons are
// exactly the same as variants, just a different type"). Thin `*Variants` / `*Addons`
// wrappers below preserve each caller's intent.
async function listChildren(orgId, itemId, type = 'variant') {
  const own = await pool.query(
    `SELECT id FROM items WHERE (id::text = $1 OR bpin = $1) AND org_id = $2 AND deleted_at IS NULL`,
    [itemId, orgId]
  );
  if (!own.rows.length) return null;
  const r = await pool.query(
    `SELECT id, bpin, name, description, base_price, unit, serves, time_unit, lead_time_days, attributes, images
       FROM items WHERE parent_item_id = $1 AND type = $2 AND deleted_at IS NULL
      ORDER BY sort_order NULLS LAST, created_at`,
    [own.rows[0].id, type]
  );
  return r.rows;
}

async function saveChildren(orgId, itemId, children, type = 'variant') {
  const list = Array.isArray(children) ? children : [];
  return withTransaction(async (client) => {
    const own = await client.query(
      `SELECT id, category_id, status, approval_status FROM items WHERE (id::text = $1 OR bpin = $1) AND org_id = $2 AND deleted_at IS NULL`, [itemId, orgId]
    );
    if (!own.rows.length) return null;
    const realId = own.rows[0].id; // itemId may be a BPIN — use the resolved UUID
    // Children INHERIT the parent's category so the standalone item editor (which requires
    // a category to save) can edit them, and so they group under the real category in My
    // Shop (pV2-STORE-VARIANT-CHILDREN-01, Liam 2026-11-25).
    const parentCat = own.rows[0].category_id;
    // pV2-STORE-CHILD-LIFECYCLE-01 — a variant/add-on is PART of its parent, live
    // exactly when the parent is (Liam 2026-11-26). New children inherit the parent's
    // CURRENT lifecycle (not a hardcoded 'active'/'approved'): add a variant to a
    // pending parent and it's pending too. Parent approve/activate then cascades the
    // rest (see update()).
    const parentStatus = own.rows[0].status;
    const parentApproval = own.rows[0].approval_status;
    const existing = await client.query(
      `SELECT id FROM items WHERE parent_item_id = $1 AND type = $2 AND deleted_at IS NULL`, [realId, type]
    );
    const keep = new Set(list.filter((v) => v.id).map((v) => v.id));
    for (const row of existing.rows) {
      if (!keep.has(row.id)) await client.query(`UPDATE items SET deleted_at = NOW() WHERE id = $1`, [row.id]);
    }
    let pos = 0; // 1-based display order, from the authored table order (named rows only)
    for (const v of list) {
      const nm = String(v.name || '').trim();
      if (!nm) continue;
      pos += 1;
      const cost = v.cost == null || v.cost === '' ? null : Number(v.cost);
      const serves = v.serves == null || v.serves === '' ? null : Number(v.serves);
      const timeUnit = v.timeUnit ? String(v.timeUnit) : null; // the 'week'/'day'/… granularity when unit='time'
      const lead = v.leadTime == null || v.leadTime === '' ? null : Number(v.leadTime);
      // pV2-ADDONS-02 Details — per-part describe-groups (measurements/materials/style/features/
      // specifications), filtered client-side, merged into the child's attributes.
      const groups = (v.groups && typeof v.groups === 'object' && !Array.isArray(v.groups)) ? v.groups : {};
      const attrs = JSON.stringify({
        ...(v.capacity != null && v.capacity !== '' ? { capacity: Number(v.capacity) } : {}),
        ...(v.size ? { size: String(v.size) } : {}),
        ...(v.color ? { color: String(v.color) } : {}),
        // pV2-ADDONS-02 — a bundle part's default qty + per-part lock (buyer can't change qty).
        ...(v.qty != null && v.qty !== '' ? { qty: Number(v.qty) } : {}),
        ...(v.lock ? { lock: true } : {}),
        // pV2-ADDONS-BUNDLE-REF-01 — back-links to the catalogue item/variant this part was
        // curated from (null for a hand-typed part); power the colour cascade + provenance.
        ...(v.sourceItemId ? { source_item_id: String(v.sourceItemId) } : {}),
        ...(v.variantId ? { variant_id: String(v.variantId) } : {}),
        ...groups,
      });
      const imgs = JSON.stringify(Array.isArray(v.images) ? v.images : []);
      if (v.id && keep.has(v.id)) {
        // category_id only set when the parent has one (never NULL over an existing value).
        await client.query(
          `UPDATE items SET name=$2, description=$3, base_price=$4, unit=$5, serves=$6, attributes=$7::jsonb, images=$8::jsonb,
                  category_id=COALESCE($10, category_id), sort_order=$11, time_unit=$13, lead_time_days=$14, updated_at=NOW()
            WHERE id=$1 AND parent_item_id=$9 AND type=$12`,
          [v.id, nm, v.description || null, cost, v.unit || null, serves, attrs, imgs, realId, parentCat, pos, type, timeUnit, lead]
        );
      } else {
        await client.query(
          `INSERT INTO items (org_id, parent_item_id, category_id, name, description, base_price, unit, serves, attributes, images, sort_order, type, time_unit, lead_time_days, status, approval_status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15,$16)`,
          [orgId, realId, parentCat, nm, v.description || null, cost, v.unit || null, serves, attrs, imgs, pos, type, timeUnit, lead, parentStatus, parentApproval]
        );
      }
    }
    const rows = await client.query(
      `SELECT id, bpin, name, description, base_price, unit, serves, time_unit, lead_time_days, attributes, images
         FROM items WHERE parent_item_id=$1 AND type=$2 AND deleted_at IS NULL
        ORDER BY sort_order NULLS LAST, created_at`, [realId, type]
    );
    return rows.rows;
  });
}

// Type-specific wrappers — same engine, fixed `type`.
const listVariants = (orgId, itemId) => listChildren(orgId, itemId, 'variant');
const saveVariants = (orgId, itemId, variants) => saveChildren(orgId, itemId, variants, 'variant');
const listAddons = (orgId, itemId) => listChildren(orgId, itemId, 'addon');
const saveAddons = (orgId, itemId, addons) => saveChildren(orgId, itemId, addons, 'addon');
// pV2-STORE-BUNDLE-01 — bundle parts: a SEPARATE child collection (type='bundle'), distinct
// from optional add-ons (type='addon'). Bundle parts auto-prefill the shopper's cart; the
// `lock` flag only fixes their qty. Same reconcile engine, fixed `type` (Liam 2026-11-30).
const listBundleParts = (orgId, itemId) => listChildren(orgId, itemId, 'bundle');
const saveBundleParts = (orgId, itemId, parts) => saveChildren(orgId, itemId, parts, 'bundle');
// pV2-STORE-SPACES-01 — bookable spaces (type='space') for venue items — same reconcile engine.
const listSpaces = (orgId, itemId) => listChildren(orgId, itemId, 'space');
const saveSpaces = (orgId, itemId, spaces) => saveChildren(orgId, itemId, spaces, 'space');

async function listOptions(itemId) {
  const r = await pool.query(
    `SELECT id, name, base_price, unit, quantity, category_id, type, description, images
       FROM items WHERE parent_item_id = $1 AND deleted_at IS NULL ORDER BY created_at`,
    [itemId]
  );
  return r.rows.map(toItemComponent);
}

/** Status rollup for ONE org's own items (supplier home "Next steps"). */
async function statusCountsForOrg(orgId) {
  const r = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE approval_status = 'draft')                             AS draft,
       COUNT(*) FILTER (WHERE approval_status = 'pending')                           AS pending,
       COUNT(*) FILTER (WHERE approval_status = 'rejected')                          AS rejected,
       COUNT(*) FILTER (WHERE approval_status = 'approved' AND status <> 'active')   AS ready_to_promote,
       COUNT(*) FILTER (WHERE approval_status = 'approved' AND status = 'active')    AS live,
       COUNT(*)                                                                       AS total
     FROM items
     WHERE org_id = $1 AND deleted_at IS NULL
       AND type IS DISTINCT FROM 'component'
       AND parent_item_id IS NULL`,
    [orgId]
  );
  const row = r.rows[0] || {};
  return {
    draft: Number(row.draft ?? 0),
    pending: Number(row.pending ?? 0),
    rejected: Number(row.rejected ?? 0),
    readyToPromote: Number(row.ready_to_promote ?? 0),
    live: Number(row.live ?? 0),
    total: Number(row.total ?? 0),
  };
}

// ── Shared item WRITE-POLICY (one definition) ────────────────────────────────
/** Create an item for `orgId`. approval_status defaults to `defaultStatus`
 *  (store: 'draft'; admin: 'pending'); status forced 'new' (only goes 'active'
 *  when a ballpark admin approves + it's activated). Fires the lazy auto-classify. */
async function createForOrg({ data, orgId, defaultStatus, skipClassify = false }) {
  const item = await create({
    ...data,
    org_id: orgId, // sacred — from the caller (session or :orgId), never the body
    approval_status: data.approval_status || defaultStatus,
    status: 'new',
  });
  const tagNames = await syncItemTags(item.id, data.tags);
  if (tagNames !== undefined) item.tags = tagNames;
  if (!skipClassify) {
    require('./classification.service').classifyAndApply(item.id).catch((e) =>
      console.warn('[auto-classify] item', item.id, 'failed:', e.message)
    );
  }
  return item;
}

/** Edit a caller-owned item. Approved items: fields editable but photos + status
 *  LOCKED (no re-review, stays live). Non-approved: editing re-enters the
 *  draft/pending flow and the item goes offline (status='new') until re-approved. */
async function applyEdit(existing, data, { defaultStatus }) {
  let result;
  if (existing.approval_status === 'approved') {
    const fields = { ...data };
    delete fields.images;
    delete fields.approval_status;
    delete fields.status;
    result = await update(existing.id, fields);
  } else {
    result = await update(existing.id, {
      ...data,
      approval_status: data.approval_status || defaultStatus,
      status: 'new',
    });
  }
  // Tags are merchandising links, not an items column — synced here for both
  // branches (a What's Hot toggle on an approved item stays live, no re-review).
  const tagNames = await syncItemTags(existing.id, data.tags);
  if (tagNames !== undefined && result) result.tags = tagNames;
  return result;
}

// pV2-SUPPLIER-CART-DEMAND-01 — "Most Added This Month" (profile card).
// How many project carts each of the caller's OWN items has been added to this
// calendar month. Reads the owner-run supplier_item_cart_demand view (0069),
// which is SELF-SCOPED to the caller's org via app.current_org_id, then joins the
// caller's live items for name + hero image. Both metrics are returned so the
// client can flip "most added" (count) / "most valuable" (value) without a refetch.
async function cartDemand(orgId, limit = 5) {
  const result = await pool.query(
    `SELECT i.id AS item_id, i.name, i.bpin, i.images,
            d.in_carts, d.cart_value
       FROM supplier_item_cart_demand d
       JOIN items i ON i.id = d.item_id
      WHERE i.org_id = $1
        AND i.deleted_at IS NULL
      ORDER BY d.in_carts DESC, d.cart_value DESC, i.name ASC
      LIMIT $2`,
    [orgId, limit],
  );
  return result.rows.map((r) => ({
    itemId: r.item_id,
    name: r.name,
    bpin: r.bpin,
    imageUrl: heroFromImages(r.images),
    inCarts: Number(r.in_carts),
    cartValue: Number(r.cart_value),
  }));
}

module.exports = { getAll, getById, getTagsByCategory, countsByCategory, create, update, softDelete, duplicate, listComponents, saveComponents, listChildren, saveChildren, listVariants, saveVariants, listAddons, saveAddons, listBundleParts, saveBundleParts, listSpaces, saveSpaces, listOptions, statusCountsForOrg, createForOrg, applyEdit, cartDemand };
