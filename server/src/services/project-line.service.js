// pV2-PROJECTS-S2 (rebuild) — the project LINE layer on the freeze + overlay
// model (DATA-MODEL-REDESIGN §"Line cluster — LOCKED"). Supersedes UNIFY-01's
// single merged line-state table (projects.service.js's dormant item/estimate
// functions, which read the old price_current/flat_total/logical_line_id/
// supplier_org_id columns that no longer exist).
//
// Three tables:
//   project_items        — the STATIC frozen requirement (a faithful clone of
//                          the catalogue item at add; item_id = provenance only,
//                          NULL = custom). Agent definitional edits at S2 land
//                          HERE (the agent is still shaping the requirement; no
//                          provider has engaged).
//   project_item_quotes  — the sparse NULL-means-inherit OVERLAY, one row per
//                          (requirement × provider). At S2 there are NO engaged
//                          providers, so the only quote row that can exist is the
//                          agent's own self-quote (project_provider_id IS NULL),
//                          used solely to hold the two quote-native agent fields
//                          (quote_description — FR-00229 — and the details calc
//                          note). The estimate therefore falls through the
//                          COALESCE overlay to the frozen values.
//   project_item_matches — per-requirement AI provenance (1:1): source
//                          'catalogue' (marketplace add) / 'custom' (ad-hoc line).
//
// Current agreed form = COALESCE(quote.field, project_items.field). The pricing
// SSOT (line-pricing.js lineTotal / line-total.util.js lineTotalSql) is fed the
// RESOLVED values — the estimate aggregation runs lineTotalSql over a derived
// `pi` that resolves the overlay, so the golden contract test stays untouched.
//
// org_id is sacred: callers ALWAYS pass req.user.org_id (JWT), NEVER the body.

const pool = require('../db/pool');
const { withTransaction } = require('../db/with-transaction');
const { computeEstimate } = require('./estimate');
const { lineTotalSql } = require('./line-total.util');
const mev = require('./message-event.service'); // deriveLineState — per-line accepted state

// ── helpers ────────────────────────────────────────────────────────────────

/** First entry with is_hero, else images[0]; null when empty. items.image_url
 *  was dropped in the rebuild (0015) — the hero is derived from the images
 *  jsonb. Mirrors item.service.js heroFromImages so the cloned image matches. */
function heroFromImages(images) {
  if (!Array.isArray(images) || images.length === 0) return null;
  const hero = images.find((i) => i && i.is_hero);
  const pick = hero || images[0];
  return pick && pick.url ? pick.url : null;
}

function toPositiveInt(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

/** pV2-STORE-VARIANTS-UPCHARGE-01 — normalise the chosen variant to a JSON
 *  string to store, or null when there's no meaningful variant. */
function normaliseVariant(variant) {
  if (!variant) return null;
  const hasValues = variant.values && Object.keys(variant.values).length > 0;
  if (!variant.label && !variant.upcharge && !hasValues) return null;
  return JSON.stringify({
    values: variant.values ?? {},
    upcharge: Number(variant.upcharge) || 0,
    label: variant.label ?? null,
  });
}

/** Smart default quantity (pV2-QUANTITY-01, simplified for the rebuild): a pack
 *  size (serves) wins — ceil(guests / serves); else a per-guest / per-day unit
 *  seeds from the project field; else 1. The v2dev item_unit codelist carries no
 *  auto-fill mapping yet (meta is empty), so the unit→field map is explicit. */
function defaultQuantity(unit, serves, project) {
  if (serves && Number(serves) > 0) {
    const g = Number(project.guest_count);
    return Number.isFinite(g) && g >= 1 ? Math.ceil(g / Number(serves)) : 1;
  }
  if (unit === 'per_guest' || unit === 'head' || unit === 'cover') return toPositiveInt(project.guest_count);
  if (unit === 'day') return toPositiveInt(project.duration_days);
  return 1;
}
/** pV2-STORE-QTY-TIME-01 — the default HOW LONG (duration) for a line. A `time`
 *  item seeds its duration from the project's duration_days; every other unit has
 *  no duration (null maps to 1 in the SSOT formula). NB only `time` (the new model)
 *  gets this — a legacy `day` line keeps its duration in quantity, so periods stays
 *  null there to avoid double-counting (rate x duration x duration). */
function defaultPeriods(unit, project) {
  if (unit === 'time') return toPositiveInt(project.duration_days);
  return null;
}

// ── the resolved overlay (COALESCE(self-quote, frozen requirement)) ──────────
// The self-quote is the agent-own row (project_provider_id IS NULL). At S2 no
// quote rows exist for pricing, so every COALESCE falls through to the frozen
// project_items values (a self-quote row only ever holds the agent's
// quote_description / details text). S3 widens this to per-provider overlays.
//
// The overlay join is parametrised by its predicate so the estimate path keeps
// the agent self-quote (IS NULL — untouched, golden test unaffected) while the
// inbox can resolve a specific PROVIDER's overlay (project_provider_id = …) via
// resolvedFrom()/quoteLineJoin() + lineByIdForProvider() (pV2-PROJECTS-S3).
function resolvedFrom(overlayPredicate) {
  return `
  project_items pi0
  LEFT JOIN project_item_quotes q
    ON q.project_item_id = pi0.id
   AND ${overlayPredicate}
   AND q.deleted_at IS NULL`;
}
const SELF_QUOTE_PRED = 'q.project_provider_id IS NULL';
const RESOLVED_FROM = resolvedFrom(SELF_QUOTE_PRED);

// The resolved column set. Exposes every field lineTotalSql reads off `pi`
// (quantity / variant / installed / install_cost / install_unit / flat_total /
// price_current / base_price) so the estimate can run the SQL mirror over it.
const RESOLVED_COLS = `
  pi0.id, pi0.project_id, pi0.project_category_id, pi0.item_id, pi0.created_at,
  pi0.parent_id, pi0.kind,
  (pi0.item_id IS NULL)                                   AS is_custom,
  pi0.installed                                           AS installed,
  pi0.base_price                                          AS base_price,
  COALESCE(q.name, pi0.name)                              AS name,
  COALESCE(q.description, pi0.description)                AS description,
  COALESCE(q.attributes, pi0.attributes)                  AS attributes,
  COALESCE(q.variant, pi0.variant)                        AS variant,
  COALESCE(q.image_url, pi0.image_url)                    AS image_url,
  COALESCE(q.unit, pi0.unit)                              AS unit,
  COALESCE(q.quantity, pi0.quantity)                      AS quantity,
  pi0.periods                                             AS periods,
  COALESCE(q.currency, pi0.currency)                      AS currency,
  COALESCE(q.install_description, pi0.install_description) AS install_description,
  COALESCE(q.install_cost, pi0.install_cost)              AS install_cost,
  COALESCE(q.install_unit, pi0.install_unit)              AS install_unit,
  q.price_current                                         AS price_current,
  q.price_override                                        AS flat_total,
  q.quote_description                                     AS quote_description,
  q.details                                               AS details,
  q.status                                                AS quote_status`;

// The estimate's per-line total. REUSES the pricing SSOT's SQL mirror unchanged
// (current = the negotiated per-unit from the overlay; base = the frozen
// per-unit guide; flat honours the overlay's price_override). The derived `pi`
// below supplies these as resolved columns; `i` (live catalogue item) supplies
// the volume tiers + install fallback — exactly the relations lineTotalSql reads.
const ESTIMATE_LINE_SQL = lineTotalSql({ current: 'pi.price_current', base: 'pi.base_price', flat: true });

// The project estimate cascade — ONE definition, shared by the single-project
// read (getEstimate, the detail hero) and the per-org batch (listBallparkTotals,
// the list cards) so a card's total can never drift from its hero. hard_subtotal
// = Σ the categorised (bucketed) lines, raw; fees_subtotal = Σ the uncategorised
// agent lines; line_count = how many lines (0 → the card shows "—"). Margin marks
// up hard costs only (services/estimate.js). Rates resolve from project_settings
// COALESCE the org defaults (null = inherit); budget stays agency-private. `where`
// is the only thing that differs (one project vs the org's projects).
function cascadeSql(where) {
  return `
  SELECT p.id AS project_id,
    COALESCE(ps.margin_pct,      o.default_margin_pct)      AS margin_pct,
    COALESCE(ps.contingency_pct, o.default_contingency_pct) AS contingency_pct,
    COALESCE(ps.insurance_pct,   o.default_insurance_pct)   AS insurance_pct,
    sub.hard_subtotal, sub.fees_subtotal, sub.line_count
  FROM projects p
  JOIN orgs o ON o.id = p.org_id
  LEFT JOIN project_settings ps ON ps.project_id = p.id,
  LATERAL (
    SELECT COALESCE(SUM(lt) FILTER (WHERE cat_id IS NOT NULL), 0) AS hard_subtotal,
           COALESCE(SUM(lt) FILTER (WHERE cat_id IS NULL),     0) AS fees_subtotal,
           COUNT(*) AS line_count
      FROM (
        SELECT (${ESTIMATE_LINE_SQL}) AS lt, pi.project_category_id AS cat_id
          FROM ( SELECT ${RESOLVED_COLS}
                   FROM ${RESOLVED_FROM}
                  WHERE pi0.project_id = p.id
                    AND pi0.deleted_at IS NULL
                    -- top-level lines + their add-on children (pV2-ADDONS-02 bundle); the
                    -- dormant buildup/component children (parent_id, non-addon) stay excluded.
                    AND (pi0.parent_id IS NULL OR pi0.kind = 'addon') ) pi
          LEFT JOIN items i ON i.id = pi.item_id        -- live tiers + install fallback
      ) x
  ) sub
  ${where}`;
}
const ESTIMATE_SQL = cascadeSql('WHERE p.id = $1 AND p.org_id = $2 AND p.deleted_at IS NULL');
const ORG_ESTIMATE_SQL = cascadeSql('WHERE p.org_id = $1 AND p.deleted_at IS NULL');

// The QuoteLine projection. Category NAME/visuals live-join from categories via
// the project_categories bucket (project_category_id → pc → c) so a category
// rename propagates; the bucket id is the stable grouping key the client sends
// back on a custom add. The ORIGINAL library item (item_id) supplies the inbox
// brief's lib_* (S3) + the live volume tiers the pricing module needs.
function quoteLineJoin(overlayFrom) {
  return `
  SELECT ${RESOLVED_COLS},
         c.name AS category_name, c.icon_name AS category_icon_name,
         i.description AS i_description,
         i.name AS lib_name, i.description AS lib_description, i.base_price AS lib_base_price,
         i.install_description AS lib_install_description, i.images AS lib_images,
         i.attributes -> 'price_tiers' AS price_tiers,
         -- The live item's variant/add-on CHILDREN, so the project Quick-view can render the
         -- variant picker (with the line's chosen variant pre-selected) — mirrors the marketplace
         -- projection (pV2-STORE-VARIANT-CHILDREN-01; Liam 2026-11-28).
         (SELECT COALESCE(json_agg(json_build_object(
                   'id', ch.id, 'bpin', ch.bpin, 'name', ch.name, 'description', ch.description,
                   'cost', ch.base_price, 'unit', ch.unit, 'serves', ch.serves, 'timeUnit', ch.time_unit,
                   'attributes', ch.attributes, 'images', ch.images, 'type', ch.type
                 ) ORDER BY ch.sort_order NULLS LAST, ch.created_at), '[]'::json)
            FROM items ch WHERE ch.parent_item_id = pi0.item_id
              AND ch.type IN ('variant', 'addon', 'space') AND ch.deleted_at IS NULL) AS children,
         i.install_cost AS i_install_cost, i.install_description AS i_install_description,
         i.install_unit AS i_install_unit, i.serves AS i_serves, i.time_unit AS time_unit,
         -- Catalogue lines: the item owner. Custom lines: the supplier asked to
         -- cost it (0033; NULL = the agent's own line).
         COALESCE(i.org_id, pi0.requested_provider_org_id) AS supplier_id,
         COALESCE(o.name, ic.name) AS supplier_name, COALESCE(o.city, ic.city) AS supplier_city,
         -- pV2-INVITE-SUPPLIER-01: 'active' (directory) | 'pending' (invited, not joined).
         COALESCE(ic.status, CASE WHEN o.id IS NOT NULL THEN 'active' END) AS supplier_status,
         EXISTS (SELECT 1 FROM items ci WHERE ci.parent_item_id = pi0.item_id AND ci.deleted_at IS NULL) AS has_options,
         -- pV2-PROJECTS-S3: real send-state. A line is OUT FOR QUOTE once it's
         -- briefed (a message_relation exists on any project message about it);
         -- else it's still in the editable cart (to_send). This moves sent lines
         -- out of the estimate cart + into the Final view's read-only slice.
         EXISTS (SELECT 1 FROM message_relations mr
                   JOIN messages m ON m.id = mr.message_id AND m.deleted_at IS NULL
                  WHERE mr.project_item_id = pi0.id) AS sent
    FROM ${overlayFrom}
    LEFT JOIN project_categories pc ON pc.id = pi0.project_category_id
    LEFT JOIN categories c ON c.id = pc.category_id
    LEFT JOIN items i ON i.id = pi0.item_id
    -- Supplier (catalogue owner) read CROSS-ORG via the sanctioned public
    -- directory, NOT orgs (orgs_self RLS is own-org-only, so a direct join
    -- returns NULL for another org's supplier → the UI showed "Supplier"). The
    -- directory is owner-run + security_barrier and exposes only marketplace-card
    -- columns for ACTIVE suppliers (0019).
    LEFT JOIN supplier_directory o ON o.id = COALESCE(i.org_id, pi0.requested_provider_org_id)
    -- pV2-INVITE-SUPPLIER-01: a PENDING supplier the agency invited isn't in the
    -- directory (active-only) and orgs RLS hides it — read it through the gated
    -- definer (0034; returns a row only when the caller's org has an invite).
    -- Only probed for a custom line routed to an org the directory doesn't list.
    LEFT JOIN LATERAL public.invited_supplier_contact(pi0.requested_provider_org_id) ic
           ON o.id IS NULL AND pi0.requested_provider_org_id IS NOT NULL`;
}
const QUOTE_LINE_JOIN = quoteLineJoin(RESOLVED_FROM);

/** The chosen variant's own description (the per-value markdown, e.g. a menu's
 *  courses) resolved from the item's variant definitions by matching the chosen
 *  value in each dimension. Joins multiple dimensions' descriptions. Null if none. */
function variantDescriptionFrom(variant, attributes) {
  const dims = attributes?.variants?.dimensions;
  if (!variant?.values || !Array.isArray(dims)) return null;
  const parts = [];
  for (const dim of dims) {
    const chosen = variant.values[dim.name];
    if (chosen == null) continue;
    const val = (dim.values || []).find((v) => v.value === chosen);
    if (val?.description) parts.push(val.description);
  }
  return parts.length ? parts.join('\n\n') : null;
}

function toQuoteLine(row) {
  // The resolved per-unit "now": the negotiated overlay rate wins, else the
  // frozen guide base. (At S2 price_current is always null → base_price.)
  const basePrice = row.price_current != null
    ? Number(row.price_current)
    : (row.base_price == null ? null : Number(row.base_price));
  const variant =
    row.variant && (row.variant.label || row.variant.upcharge ||
      (row.variant.values && Object.keys(row.variant.values).length))
      ? row.variant
      : null;
  return {
    id: row.id, // project_items row id — the ONE key every per-line mutation uses
    itemId: row.item_id,
    // pV2-ADDONS-02 — bundle linkage: addon children carry parentId (their parent line's
    // id) + kind='addon'; a top-level line has parentId null / kind null.
    parentId: row.parent_id ?? null,
    kind: row.kind ?? null,
    isCustom: !!row.is_custom, // derived item_id IS NULL
    name: row.name,
    description: row.description ?? row.i_description ?? null,
    basePrice,
    // The snapshot attributes + the live variant/add-on children — so the project Quick-view
    // can render the variant picker with the line's chosen variant pre-selected (Liam 2026-11-28).
    attributes: row.attributes ?? null,
    children: Array.isArray(row.children) ? row.children : [],
    priceTiers: row.price_tiers ?? null, // live catalogue tiers (null for custom)
    negotiated: row.price_current != null, // suppresses list tiers in the module
    flatTotal: row.flat_total == null ? null : Number(row.flat_total),
    installCost: row.install_cost != null ? Number(row.install_cost)
      : (row.i_install_cost == null ? null : Number(row.i_install_cost)),
    installDescription: row.install_description ?? row.i_install_description ?? null,
    installUnit: row.install_unit ?? row.i_install_unit ?? null,
    installed: row.installed ?? null,
    unit: row.unit,
    // The live item's time unit (week/day/…) so the line's rate reads "per week" not
    // "per time" (display only — frozen snapshot is the flagged follow-up).
    timeUnit: row.time_unit ?? null,
    // Unit-driven "serves" (platter pack size). Catalogue-sourced for now; the
    // project-item snapshot is the flagged follow-up (Liam's "use the project item").
    serves: row.i_serves != null ? Number(row.i_serves) : null,
    imageUrl: row.image_url,
    quantity: Number(row.quantity ?? 1),
    // pV2-STORE-QTY-TIME-01 — HOW LONG (duration) for a `time` line; null ⇒ 1.
    periods: row.periods == null ? null : Number(row.periods),
    categoryId: row.project_category_id ?? null,
    categoryName: row.category_name ?? null,
    categoryIconName: row.category_icon_name || null,
    categoryCoverUrl: null, // v2dev categories carry no cover image → icon fallback
    supplierId: row.supplier_id ?? null, // the catalogue owner; engagement is S3
    supplierName: row.supplier_name ?? null, // from supplier_directory (cross-org)
    supplierCity: row.supplier_city ?? null, // locality via the directory
    // pV2-INVITE-SUPPLIER-01: 'pending' = invited, not joined → Invited pill + send held.
    supplierStatus: row.supplier_status ?? null,
    supplierCurrency: row.currency ?? null, // the frozen line currency (travels with price)
    // pV2-PROJECTS-S3: derived send-state. Briefed → out_for_quote (read-only in
    // the estimate, managed in the inbox); unbriefed → to_send (editable cart).
    // The nuanced per-provider negotiation status lives on the inbox thread item.
    status: row.sent ? 'out_for_quote' : 'to_send',
    libName: row.lib_name ?? null,
    libDescription: row.lib_description ?? null,
    libBasePrice: row.lib_base_price == null ? null : Number(row.lib_base_price),
    libServices: row.lib_install_description ?? null,
    libImageUrl: heroFromImages(row.lib_images),
    hasOptions: row.has_options ?? false,
    optionOfLineId: null, // buildup shelved
    extras: [], // buildup shelved
    components: [], // buildup shelved
    details: row.details ?? null, // quote-native (agent self-quote overlay)
    quoteDescription: row.quote_description ?? null, // FR-00229 (agent-owned)
    variant,
    variantDescription: variantDescriptionFrom(variant, row.attributes),
  };
}

/** One resolved quote line by project_items row id. Works on a pool or a
 *  transaction client (add/patch responses reuse the add's txn client). */
async function lineById(db, id) {
  const r = await db.query(`${QUOTE_LINE_JOIN} WHERE pi0.id = $1`, [id]);
  return r.rows.length ? toQuoteLine(r.rows[0]) : null;
}

/** pV2-PROJECTS-S3 — one resolved quote line against a SPECIFIC provider's
 *  overlay (project_provider_id = providerId), so the inbox line-preview shows
 *  that provider's negotiated form (name/price/install), not the agent
 *  self-quote. Same projection/mapping as lineById — only the overlay predicate
 *  differs. Null if the line doesn't exist / isn't readable under RLS. */
async function lineByIdForProvider(db, id, providerId) {
  const from = resolvedFrom('q.project_provider_id = $2');
  const r = await db.query(`${quoteLineJoin(from)} WHERE pi0.id = $1`, [id, providerId]);
  return r.rows.length ? toQuoteLine(r.rows[0]) : null;
}

/** Batched sibling of lineByIdForProvider — resolves MANY lines for ONE provider in
 *  a single round-trip. The inbox summary assembles every project's threads, so the
 *  per-item lineByIdForProvider call was an N+1 across projects × items. Returns
 *  Map(project_items.id → resolved line). (Liam 2026-11-19 — inbox paint perf.) */
async function linesByIdsForProvider(db, ids, providerId) {
  if (!ids || !ids.length) return new Map();
  const from = resolvedFrom('q.project_provider_id = $2');
  const r = await db.query(`${quoteLineJoin(from)} WHERE pi0.id = ANY($1::uuid[])`, [ids, providerId]);
  const map = new Map();
  for (const row of r.rows) map.set(row.id, toQuoteLine(row));
  return map;
}

// quote-native fields the agent self-quote overlay carries (patch key → column).
const SELF_QUOTE_COLS = { details: 'details', quoteDescription: 'quote_description' };

/** Upsert the agent's own self-quote overlay row (project_provider_id IS NULL)
 *  and set the given quote-native field(s). Runs on a transaction client. The
 *  overlay row's org_id = the requirement's org (never the body). */
async function upsertSelfQuote(client, projectItemId, orgId, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const existing = await client.query(
    `SELECT id FROM project_item_quotes
      WHERE project_item_id = $1 AND project_provider_id IS NULL AND deleted_at IS NULL
      FOR UPDATE`,
    [projectItemId]
  );
  if (existing.rows.length) {
    const sets = keys.map((k, i) => `${SELF_QUOTE_COLS[k]} = $${i + 2}`);
    await client.query(
      `UPDATE project_item_quotes SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`,
      [existing.rows[0].id, ...keys.map((k) => fields[k])]
    );
  } else {
    const cols = keys.map((k) => SELF_QUOTE_COLS[k]);
    const place = keys.map((_, i) => `$${i + 3}`);
    await client.query(
      `INSERT INTO project_item_quotes (org_id, project_item_id, project_provider_id, ${cols.join(', ')})
       VALUES ($1, $2, NULL, ${place.join(', ')})`,
      [orgId, projectItemId, ...keys.map((k) => fields[k])]
    );
  }
}

/** Find (or create) the project_categories bucket for a catalogue category, so
 *  a marketplace-added line hangs off a bucket (the data-model spine) and counts
 *  as a HARD cost (margin applies). Mirrors scaffoldCategories' ON CONFLICT on
 *  the partial unique index (project_id, category_id) WHERE deleted_at IS NULL.
 *  Runs on a transaction client. Null categoryId → null (uncategorised = a fee). */
async function resolveProjectCategory(client, projectId, categoryId) {
  if (!categoryId) return null;
  // Group under the HIGHEST-LEVEL (root) category, not the leaf subcategory —
  // matches the AI create-flow buckets (scaffoldCategories' AI_TO_DB maps to
  // top-level names, parent_id IS NULL). Walk the categories tree up to the root.
  const root = await client.query(
    `WITH RECURSIVE up AS (
       SELECT id, parent_id FROM categories WHERE id = $1 AND deleted_at IS NULL
       UNION ALL
       SELECT c.id, c.parent_id FROM categories c
         JOIN up ON c.id = up.parent_id WHERE c.deleted_at IS NULL
     )
     SELECT id FROM up WHERE parent_id IS NULL LIMIT 1`,
    [categoryId]
  );
  const topId = root.rows[0]?.id ?? categoryId; // fallback: the category itself
  const found = await client.query(
    `SELECT id FROM project_categories
      WHERE project_id = $1 AND category_id = $2 AND deleted_at IS NULL LIMIT 1`,
    [projectId, topId]
  );
  if (found.rows.length) return found.rows[0].id;
  const ins = await client.query(
    `INSERT INTO project_categories (project_id, category_id, status, sort_order)
     VALUES ($1, $2, 'draft',
       COALESCE((SELECT MAX(sort_order) + 1 FROM project_categories
                  WHERE project_id = $1 AND deleted_at IS NULL), 0))
     ON CONFLICT (project_id, category_id) WHERE deleted_at IS NULL DO NOTHING
     RETURNING id`,
    [projectId, topId]
  );
  if (ins.rows.length) return ins.rows[0].id;
  // lost the ON CONFLICT race — re-read the row the other writer created.
  const re = await client.query(
    `SELECT id FROM project_categories
      WHERE project_id = $1 AND category_id = $2 AND deleted_at IS NULL LIMIT 1`,
    [projectId, topId]
  );
  return re.rows[0]?.id ?? null;
}

// ── reads ────────────────────────────────────────────────────────────────

/** The project's quote lines (resolved frozen + overlay). Null if the project
 *  isn't the org's (→ 404). Dormant buildup children (parent_id) never list. */
async function listItems(orgId, projectId) {
  const owns = await pool.query(
    `SELECT 1 FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
    [projectId, orgId]
  );
  if (!owns.rows.length) return null;
  const r = await pool.query(
    `${QUOTE_LINE_JOIN}
      WHERE pi0.project_id = $1 AND pi0.deleted_at IS NULL
        -- top-level lines + their add-on children (pV2-ADDONS-02 bundle); the client nests
        -- the children under their parent. Order so a child follows its parent.
        AND (pi0.parent_id IS NULL OR pi0.kind = 'addon')
      ORDER BY c.name NULLS LAST, pi0.created_at ASC`,
    [projectId]
  );
  const result = r.rows.map(toQuoteLine);
  await attachAcceptance(orgId, result);
  return result;
}

/** The "both accepted" state the inbox shows is DERIVED from the message-event
 *  journal (not stored on the line). Derive it per line so the Running budget's
 *  status matches the inbox: attach buyerAccepted / sellerAccepted / bothAccepted.
 *  agencyOrgId = the project owner; from_org === it ⇒ the buyer (agency) side. */
async function attachAcceptance(agencyOrgId, lines) {
  const ids = lines.map((l) => l.id);
  if (!ids.length) return;
  const ev = await pool.query(
    `SELECT mr.project_item_id, m.from_org_id, me.status, me.created_at
       FROM message_events me
       JOIN message_relations mr ON mr.id = me.message_relation_id
       JOIN messages m ON m.id = me.message_id AND m.deleted_at IS NULL
      WHERE mr.project_item_id = ANY($1::uuid[])
      ORDER BY me.created_at ASC`,
    [ids]
  );
  const byItem = new Map();
  const lastActionAt = new Map(); // project_item_id → latest ACTION time (events are ASC)
  for (const row of ev.rows) {
    const side = row.from_org_id === agencyOrgId ? 'buyer' : 'seller';
    const arr = byItem.get(row.project_item_id) ?? [];
    arr.push({ status: row.status, side, createdAt: row.created_at });
    byItem.set(row.project_item_id, arr);
    lastActionAt.set(row.project_item_id, row.created_at);
  }

  // Conversation TURN (Liam 2026-10-30): the latest MESSAGE tagged to each line
  // (plain or action-bearing) and whether it post-dates the last action — so the
  // Running budget pill can show reply_needed/replied + bold, same as the inbox.
  const lastMsg = new Map(); // project_item_id → { at, from }
  const supplierEngaged = new Set(); // items with any message from the supplier
  const mrows = await pool.query(
    `SELECT mr.project_item_id, m.from_org_id, m.created_at
       FROM message_relations mr
       JOIN messages m ON m.id = mr.message_id AND m.deleted_at IS NULL
      WHERE mr.project_item_id = ANY($1::uuid[])
      ORDER BY m.created_at ASC`,
    [ids]
  );
  for (const row of mrows.rows) {
    lastMsg.set(row.project_item_id, { at: row.created_at, from: row.from_org_id });
    if (row.from_org_id !== agencyOrgId) supplierEngaged.add(row.project_item_id);
  }

  for (const l of lines) {
    const state = mev.deriveLineState(byItem.get(l.id) ?? [], { briefed: true });
    l.buyerAccepted = state.buyerAccepted;
    l.sellerAccepted = state.sellerAccepted;
    l.bothAccepted = state.buyerAccepted && state.sellerAccepted;
    const mi = lastMsg.get(l.id);
    const act = lastActionAt.get(l.id) ?? null;
    l.lastMessageBy = mi ? (mi.from === agencyOrgId ? 'buyer' : 'seller') : null;
    // reply_needed/replied only once pricing has started — a message strictly newer
    // than an EXISTING action; the initial brief keeps its deal code (Liam 2026-11-02).
    l.lastEventIsMessage = !!(mi && act && new Date(mi.at) > new Date(act));
    // quote_requested vs to_agree on a briefed line (Liam 2026-11-02).
    l.supplierEngaged = supplierEngaged.has(l.id);
  }
}

/** The project's estimate breakdown — the SINGLE server-computed cascade the
 *  Estimate tab + marketplace rail + project card consume (never recomputed
 *  client-side). Null if the project isn't the org's (→ 404). */
async function getEstimate(orgId, projectId) {
  const r = await pool.query(ESTIMATE_SQL, [projectId, orgId]);
  if (!r.rows.length) return null;
  // itemCount = the project's line count (the hero pill's "N items"); same
  // aggregate row the cascade total comes from, so they can't drift.
  return { ...estimateFromRow(r.rows[0]), itemCount: Number(r.rows[0].line_count) || 0 };
}

/** Run one cascade row through the SOW formula (the SAME call getEstimate and
 *  listBallparkTotals both use → card total == hero total by construction). */
function estimateFromRow(row) {
  return computeEstimate(row.hard_subtotal, {
    feesSubtotal: row.fees_subtotal,
    contingencyPct: row.contingency_pct,
    insurancePct: row.insurance_pct,
    marginPct: row.margin_pct,
  });
}

/** Every project in the org → its ballpark total, in ONE query (no N+1
 *  getEstimate). The value = the project's `projectTotal` (the full cascade, so
 *  it equals the detail hero exactly), or NULL when the project has no lines (the
 *  card renders "—"). Returns Map<projectId, number|null>. Consumed by
 *  projects.service `listForOrg` for the list cards. */
async function listBallparkTotals(orgId) {
  const r = await pool.query(ORG_ESTIMATE_SQL, [orgId]);
  const map = new Map();
  for (const row of r.rows) {
    map.set(row.project_id, Number(row.line_count) === 0 ? null : estimateFromRow(row).projectTotal);
  }
  return map;
}

// ── writes ─────────────────────────────────────────────────────────────────

/** Clone ONE catalogue item into a project_items line (the freeze clone) — shared by
 *  the parent add and each add-on extra (pV2-ADDONS-02), so the two can't drift.
 *  Idempotent on (project, item): a live clone's id is returned as-is; a soft-deleted
 *  one is revived. `kind` tags the line ('addon' for an extra, null for a normal add).
 *  Returns the row id, or null if the item isn't RLS-visible. Assumes an OPEN
 *  transaction (`client`) and an already-validated project (`proj` = its row). */
async function cloneItemLine(client, { orgId, projectId, proj, itemId, variant, quantity, periods = null, kind, parentId = null, priceOverride = null }) {
  const variantJson = normaliseVariant(variant);

  // Existing clone for this (project, item)? Lock it. Live → reuse (idempotent
  // re-add); soft-deleted → revive below.
  const existing = await client.query(
    `SELECT id, deleted_at FROM project_items
      WHERE project_id = $1 AND item_id = $2 FOR UPDATE`,
    [projectId, itemId]
  );
  const live = existing.rows.find((r) => r.deleted_at === null);
  if (live) return live.id;

  // Snapshot the catalogue item (RLS gates visibility → null if not readable).
  const snap = await client.query(
    `SELECT i.name, i.description, i.attributes, i.unit, i.base_price, i.serves,
            i.install_description, i.install_cost, i.install_unit, i.images, i.category_id,
            COALESCE(i.currency, o.default_currency) AS currency
       FROM items i LEFT JOIN orgs o ON o.id = i.org_id
      WHERE i.id = $1 AND i.deleted_at IS NULL`,
    [itemId]
  );
  if (!snap.rows.length) return null;
  const s = snap.rows[0];
  // pV2-STORE-BUNDLE-PRICING — a folded bundle part lands at £0 (priceOverride), so a priced
  // bundle isn't double-counted; else the catalogue snapshot price (Liam 2026-12-03).
  const basePrice = priceOverride != null ? priceOverride : s.base_price;
  const qty = quantity != null && quantity >= 1 ? Math.floor(quantity)
    : defaultQuantity(s.unit, s.serves, proj);
  // pV2-STORE-QTY-TIME-01 — HOW LONG. Explicit duration from the dialog wins; else a
  // `time` line seeds from the project duration (null for every non-time unit).
  const per = periods != null && periods >= 1 ? Math.floor(periods)
    : defaultPeriods(s.unit, proj);
  const pcid = await resolveProjectCategory(client, projectId, s.category_id);
  const image = heroFromImages(s.images);
  const attrs = JSON.stringify(s.attributes || {});

  const dead = existing.rows.find((r) => r.deleted_at !== null);
  let rowId;
  if (dead) {
    const up = await client.query(
      `UPDATE project_items SET
         deleted_at = NULL, deleted_by = NULL, status = 'active', kind = $15, parent_id = $16,
         project_category_id = $2, name = $3, description = $4, attributes = $5::jsonb,
         unit = $6, currency = $7, base_price = $8,
         install_description = $9, install_cost = $10, install_unit = $11,
         image_url = $12, variant = $13::jsonb, quantity = $14, periods = $17, updated_at = NOW()
        WHERE id = $1 RETURNING id`,
      [dead.id, pcid, s.name, s.description, attrs, s.unit, s.currency, basePrice,
       s.install_description, s.install_cost, s.install_unit, image, variantJson || '{}', qty, kind, parentId, per]
    );
    rowId = up.rows[0].id;
  } else {
    const ins = await client.query(
      `INSERT INTO project_items
         (org_id, project_id, project_category_id, item_id, name, description, attributes,
          quantity, unit, currency, base_price, variant,
          install_description, install_cost, install_unit, image_url, status, kind, parent_id, periods)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,'active',$17,$18,$19)
       RETURNING id`,
      [orgId, projectId, pcid, itemId, s.name, s.description, attrs,
       qty, s.unit, s.currency, basePrice, variantJson || '{}',
       s.install_description, s.install_cost, s.install_unit, image, kind, parentId, per]
    );
    rowId = ins.rows[0].id;
  }
  // AI provenance (1:1). A manual marketplace add = source 'catalogue'.
  await client.query(
    `INSERT INTO project_item_matches (org_id, project_item_id, source)
     VALUES ($1, $2, 'catalogue') ON CONFLICT (project_item_id) DO NOTHING`,
    [orgId, rowId]
  );
  return rowId;
}

/** Add a catalogue item to the project — a FREEZE clone of the item's full
 *  definition into project_items (item_id = provenance; immune to later
 *  catalogue edits), plus a project_item_matches provenance row (source
 *  'catalogue'). Idempotent: a live clone of the same item is returned as-is; a
 *  soft-deleted one is revived (re-cloned). Returns the line, or null if the
 *  project isn't the org's / the item isn't visible. Atomic (Rule 1).
 *  `extras` (pV2-ADDONS-02) = chosen add-ons, each cloned as its own `kind='addon'`
 *  line in the same transaction. */
async function addItem(orgId, projectId, itemId, variant = null, quantity = null, extras = null, installed = null, periods = null) {
  return withTransaction(async (client) => {
    const proj = await client.query(
      `SELECT guest_count, duration_days FROM projects
        WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
      [projectId, orgId]
    );
    if (!proj.rows.length) return null;

    // Resolve a variant-CHILD add → its PARENT + the child as the chosen variant (Liam
    // 2026-11-27). A variant option (a colour/package row) is NOT independently sellable —
    // its price/tiers live on the parent — so added bare it lands as a £0 orphan named after
    // the option. Snapshot the parent instead and record the option as the line's variant,
    // identical to picking it in the parent's variant picker.
    const ch = (await client.query(
      `SELECT c.parent_item_id, c.name AS child_name, c.base_price AS child_price,
              p.base_price AS parent_base,
              COALESCE(NULLIF(p.attributes #>> '{packages_meta,label}', ''), 'Package') AS dim
         FROM items c JOIN items p ON p.id = c.parent_item_id AND p.deleted_at IS NULL
        WHERE c.id = $1 AND c.type = 'variant' AND c.deleted_at IS NULL`,
      [itemId]
    )).rows[0];
    if (ch) {
      itemId = ch.parent_item_id;
      const childPrice = Number(ch.child_price) || 0;
      const parentBase = Number(ch.parent_base) || 0;
      // Absolute-priced option → upcharge carries its price (over the parent base); a free-pick
      // option (no price) → 0, so the line falls to the parent's base/volume-tier guide.
      variant = { label: ch.child_name, values: { [ch.dim]: ch.child_name }, upcharge: childPrice ? childPrice - parentBase : 0 };
    }
    // Clone the parent into its line (variant resolved above).
    const parentRowId = await cloneItemLine(client, {
      orgId, projectId, proj: proj.rows[0], itemId, variant, quantity, periods, kind: null,
    });
    if (parentRowId === null) return null;

    // Optional-services opt-in (Liam 2026-11-30): install is opt-in (project_items.installed
    // defaults false), so only flip it ON when the configure checkbox was ticked. Parent line
    // only — the install fee is a % of the parent, never set on the add-on children.
    if (installed === true) {
      await client.query(`UPDATE project_items SET installed = true WHERE id = $1`, [parentRowId]);
    }

    // pV2-ADDONS-02 — each chosen add-on extra becomes a `kind='addon'` CHILD of the
    // parent line (parent_id = the parent row). The bundle stays one unit: it sums in the
    // estimate (which now includes kind='addon' children), cascade-removes with the parent,
    // and outreach sends the single parent item. Variant resolution is parent-only.
    // pV2-STORE-BUNDLE-PRICING — the bundle's price is the PARENT's when it has one, else the sum of
    // its PARTS (Liam 2026-12-03). So fold each part (a type='bundle' source item) to £0 when the
    // parent is priced, so the quote isn't double-counted; optional add-ons (type='addon') always count.
    const exList = extras ?? [];
    const parentBase = Number((await client.query(`SELECT base_price FROM items WHERE id = $1`, [itemId])).rows[0]?.base_price) || 0;
    const parentPriced = parentBase > 0;
    const exTypes = new Map();
    if (parentPriced && exList.length) {
      const tr = await client.query(`SELECT id, type FROM items WHERE id = ANY($1::uuid[])`, [exList.map((e) => e.itemId)]);
      for (const row of tr.rows) exTypes.set(row.id, row.type);
    }
    for (const ex of exList) {
      const foldPart = parentPriced && exTypes.get(ex.itemId) === 'bundle';
      await cloneItemLine(client, {
        orgId, projectId, proj: proj.rows[0], itemId: ex.itemId,
        variant: null, quantity: ex.quantity ?? null, kind: 'addon', parentId: parentRowId,
        priceOverride: foldPart ? 0 : null,
      });
    }
    return lineById(client, parentRowId);
  });
}

/** Reconcile a parent line's add-on bundle to a desired set (pV2-ADDONS-02 full edit) —
 *  the quick-view's "Update ballpark". `extras` = the complete desired list of
 *  [{ itemId, quantity }]; this adds the newly-chosen, removes the dropped, and updates
 *  quantities on the kept, all in one transaction. Keyed on the add-on's catalogue
 *  item_id. Returns the refreshed parent line, or null if the project / parent line isn't
 *  the org's. The parent must be a top-level line (its own add-ons can't nest further). */
async function setLineExtras(orgId, projectId, lineId, extras, quantity = null, installed = null, periods = null) {
  return withTransaction(async (client) => {
    const proj = await client.query(
      `SELECT guest_count, duration_days FROM projects
        WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
      [projectId, orgId]
    );
    if (!proj.rows.length) return null;
    // The parent line must exist, be live, and be top-level (parent_id IS NULL).
    const parent = await client.query(
      `SELECT id, base_price FROM project_items
        WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL AND parent_id IS NULL
        FOR UPDATE`,
      [lineId, projectId]
    );
    if (!parent.rows.length) return null;

    // Set the parent's qty (the cart's parent-row stepper) when supplied.
    if (quantity != null && quantity >= 1) {
      await client.query(
        `UPDATE project_items SET quantity = $2, updated_at = NOW() WHERE id = $1`,
        [lineId, Math.floor(quantity)]
      );
    }
    // pV2-STORE-QTY-TIME-01 — set the parent's HOW LONG (duration) when supplied (the
    // cart parent-row "How long" stepper on a `time` line).
    if (periods != null && periods >= 1) {
      await client.query(
        `UPDATE project_items SET periods = $2, updated_at = NOW() WHERE id = $1`,
        [lineId, Math.floor(periods)]
      );
    }

    // Optional-services opt-in (Liam 2026-11-30): the configure "Update ballpark" persists the
    // install choice on the parent. Tri-state — null leaves it untouched; true/false set it (the
    // edit path can both opt in AND out, unlike add which only turns it on).
    if (installed != null) {
      await client.query(
        `UPDATE project_items SET installed = $2, updated_at = NOW() WHERE id = $1`,
        [lineId, !!installed]
      );
    }

    // Current add-on children → item_id → { id, quantity }.
    const current = await client.query(
      `SELECT id, item_id, quantity FROM project_items
        WHERE parent_id = $1 AND kind = 'addon' AND deleted_at IS NULL FOR UPDATE`,
      [lineId]
    );
    const byItem = new Map(current.rows.map((r) => [r.item_id, r]));
    const desired = new Map((extras ?? []).map((e) => [e.itemId, e.quantity ?? null]));
    // pV2-STORE-BUNDLE-PRICING — fold parts (type='bundle') to £0 when the parent is priced, so the
    // edited bundle matches the preview + add path (Liam 2026-12-03). Add-ons (type='addon') count.
    const parentPriced = Number(parent.rows[0].base_price) > 0;
    const itemTypes = new Map();
    if (parentPriced && desired.size) {
      const tr = await client.query(`SELECT id, type FROM items WHERE id = ANY($1::uuid[])`, [[...desired.keys()]]);
      for (const row of tr.rows) itemTypes.set(row.id, row.type);
    }

    // Remove the dropped (soft-delete).
    for (const row of current.rows) {
      if (!desired.has(row.item_id)) {
        await client.query(
          `UPDATE project_items SET deleted_at = NOW() WHERE id = $1`, [row.id]
        );
      }
    }
    // Add the new, update quantity on the kept.
    for (const [itemId, qty] of desired) {
      const have = byItem.get(itemId);
      if (!have) {
        await cloneItemLine(client, {
          orgId, projectId, proj: proj.rows[0], itemId,
          variant: null, quantity: qty, kind: 'addon', parentId: lineId,
          priceOverride: (parentPriced && itemTypes.get(itemId) === 'bundle') ? 0 : null,
        });
      } else if (qty != null && qty >= 1 && Math.floor(qty) !== Number(have.quantity)) {
        await client.query(
          `UPDATE project_items SET quantity = $2, updated_at = NOW() WHERE id = $1`,
          [have.id, Math.floor(qty)]
        );
      }
    }
    return lineById(client, lineId);
  });
}

function httpErr(message, status) {
  const e = new Error(message);
  e.status = status;
  return e;
}

/** Add a custom (ad-hoc) line — a project_items row with NO catalogue backing
 *  (item_id NULL → is_custom derived). All its data lives on the row; a
 *  project_item_matches row records source 'custom'. `categoryId` is a
 *  project_categories bucket id (the group it was added under; validated to this
 *  project, else dropped to null = a fee). Returns the line, null if not the
 *  org's. Atomic (Rule 1). */
async function addCustomItem(orgId, projectId, body) {
  return withTransaction(async (client) => {
    const owns = await client.query(
      `SELECT 1 FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
      [projectId, orgId]
    );
    if (!owns.rows.length) return null;
    let pcid = null;
    if (body.categoryId) {
      const pc = await client.query(
        `SELECT id FROM project_categories
          WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL`,
        [body.categoryId, projectId]
      );
      pcid = pc.rows[0]?.id ?? null;
    }
    // pV2-ADD-LINE-SUPPLIER-01 — added from a supplier's banner: record WHICH
    // supplier should cost it (requested_provider_org_id, 0033). Intent only — no
    // project_providers row until send (that row grants the supplier READ on the
    // project, 0023). The body id is never trusted as-is: it must be a listed
    // ACTIVE supplier (supplier_directory) and not the caller's org. Needs a
    // category (outreach briefs per category). The add dialog sends no cost; any
    // stray one is dropped so the supplier prices it. No supplier = the
    // agent-owned line, unchanged.
    let requestedProvider = null;
    if (body.supplierOrgId) {
      if (!pcid) throw httpErr('A line for a supplier needs a category', 400);
      if (body.supplierOrgId === orgId) throw httpErr('Unknown supplier', 400);
      // pV2-INVITE-SUPPLIER-01: OR a pending supplier THIS agency invited (an
      // org_invites row from the caller's org — the gated definer checks it).
      const sup = await client.query(
        `SELECT 1 FROM supplier_directory WHERE id = $1
         UNION ALL
         SELECT 1 FROM public.invited_supplier_contact($1) WHERE status = 'pending'
         LIMIT 1`,
        [body.supplierOrgId]
      );
      if (!sup.rows.length) throw httpErr('Unknown supplier', 400);
      requestedProvider = body.supplierOrgId;
    }
    const qty = Math.max(1, Math.round(Number(body.quantity) || 1));
    const cost = requestedProvider || body.cost == null ? null : Number(body.cost);
    const ins = await client.query(
      `INSERT INTO project_items
         (org_id, project_id, project_category_id, item_id, name, description,
          base_price, unit, quantity, installed, install_cost, install_unit, status,
          requested_provider_org_id)
       VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,$8,$9,$10,$11,'active',$12)
       RETURNING id`,
      [orgId, projectId, pcid, body.name, body.description || null,
       cost, body.unit || null, qty,
       body.installed == null ? false : !!body.installed,
       body.installCost == null ? null : Number(body.installCost),
       body.installUnit || null, requestedProvider]
    );
    const rowId = ins.rows[0].id;
    await client.query(
      `INSERT INTO project_item_matches (org_id, project_item_id, source)
       VALUES ($1, $2, 'custom') ON CONFLICT (project_item_id) DO NOTHING`,
      [orgId, rowId]
    );
    return lineById(client, rowId);
  });
}

/** Set quantity and/or install choice on a line. At S2 these write the FROZEN
 *  requirement (the agent is still shaping it; no provider engaged). Returns the
 *  line, false if no such live line, null if not the org's. Single write (the
 *  UPDATE re-scopes by project_id → the ownership read can't be raced into a
 *  cross-org write; no transaction needed per Rule 1). */
async function updateItem(orgId, projectId, lineId, patch) {
  const owns = await pool.query(
    `SELECT 1 FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
    [projectId, orgId]
  );
  if (!owns.rows.length) return null;
  const sets = [];
  const vals = [projectId, lineId];
  if (patch.quantity !== undefined) {
    vals.push(Math.max(1, Math.round(Number(patch.quantity) || 1)));
    sets.push(`quantity = $${vals.length}`);
  }
  if (patch.periods !== undefined) {
    // pV2-STORE-QTY-TIME-01 — HOW LONG (duration). The estimate TIME stepper writes
    // this (independently of quantity/HOW MANY) on a `time` line.
    vals.push(Math.max(1, Math.round(Number(patch.periods) || 1)));
    sets.push(`periods = $${vals.length}`);
  }
  if (patch.installed !== undefined) {
    // project_items.installed is NOT NULL (default false); the client's "reset
    // to default" (null) maps to false. See the ship report's behaviour note.
    vals.push(patch.installed == null ? false : !!patch.installed);
    sets.push(`installed = $${vals.length}`);
  }
  if (!sets.length) return false;
  const r = await pool.query(
    `UPDATE project_items SET ${sets.join(', ')}, updated_at = NOW()
      WHERE project_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
    vals
  );
  if (!r.rows.length) return false;
  return lineById(pool, r.rows[0].id);
}

/** Edit a line's free-text + agent-editable fields. Definitional fields
 *  (name/description/Services/cost/unit/category) write the FROZEN requirement;
 *  `details` is quote-native → the agent self-quote overlay. Authority = PROJECT
 *  ownership. Multi-target → withTransaction (Rule 1). Returns the line, null if
 *  not the caller's project, false if nothing to change. */
async function updateLineDetails(orgId, projectId, lineId, patch) {
  return withTransaction(async (client) => {
    const auth = await client.query(
      `SELECT pi.id, pi.org_id FROM project_items pi
         JOIN projects p ON p.id = pi.project_id
        WHERE pi.id = $1 AND pi.project_id = $2 AND pi.deleted_at IS NULL AND p.org_id = $3`,
      [lineId, projectId, orgId]
    );
    if (!auth.rows.length) return null;
    const lineOrg = auth.rows[0].org_id;

    const sets = [];
    const vals = [lineId];
    if (patch.name !== undefined)        { vals.push(patch.name);        sets.push(`name = $${vals.length}`); }
    if (patch.description !== undefined) { vals.push(patch.description); sets.push(`description = $${vals.length}`); }
    if (patch.services !== undefined)    { vals.push(patch.services);    sets.push(`install_description = $${vals.length}`); }
    if (patch.cost !== undefined)        { vals.push(patch.cost);        sets.push(`base_price = $${vals.length}`); }
    if (patch.unit !== undefined)        { vals.push(patch.unit);        sets.push(`unit = $${vals.length}`); }
    if (patch.categoryId !== undefined) {
      let pcid = null;
      if (patch.categoryId) {
        const pc = await client.query(
          `SELECT id FROM project_categories WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL`,
          [patch.categoryId, projectId]
        );
        pcid = pc.rows[0]?.id ?? null;
      }
      vals.push(pcid);
      sets.push(`project_category_id = $${vals.length}`);
    }
    const hasDetails = patch.details !== undefined;
    if (!sets.length && !hasDetails) return false;
    if (sets.length) {
      await client.query(
        `UPDATE project_items SET ${sets.join(', ')}, updated_at = NOW()
          WHERE id = $1 AND deleted_at IS NULL`,
        vals
      );
    }
    if (hasDetails) {
      await upsertSelfQuote(client, lineId, lineOrg, { details: patch.details || null });
    }
    return lineById(client, lineId);
  });
}

/** Set the AGENT's client-facing description (FR-00229 — the one agent-owned
 *  quote field, prints on the Quote document) on any line in their own project.
 *  Authority = PROJECT ownership; writes the agent self-quote overlay
 *  (quote_description). null/'' clears it (falls back to the supplier text).
 *  Returns the line, null if the line isn't in the caller's project. */
async function setQuoteDescription(orgId, projectId, lineId, text) {
  return withTransaction(async (client) => {
    const auth = await client.query(
      `SELECT pi.id, pi.org_id FROM project_items pi
         JOIN projects p ON p.id = pi.project_id
        WHERE pi.id = $1 AND pi.project_id = $2 AND pi.deleted_at IS NULL AND p.org_id = $3`,
      [lineId, projectId, orgId]
    );
    if (!auth.rows.length) return null;
    const value = text == null || text === '' ? null : text;
    await upsertSelfQuote(client, lineId, auth.rows[0].org_id, { quoteDescription: value });
    return lineById(client, lineId);
  });
}

/** Soft-remove a line. Returns true if a row was removed, false if none, null if
 *  the project isn't the org's. Single write (re-scoped by project_id). */
async function removeItem(orgId, projectId, lineId) {
  const owns = await pool.query(
    `SELECT 1 FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
    [projectId, orgId]
  );
  if (!owns.rows.length) return null;
  // pV2-ADDONS-02 — removing a parent takes its add-on children with it (the bundle
  // travels as one). Soft-delete is used throughout, so the FK's ON DELETE CASCADE
  // never fires; do it in one UPDATE (the line itself OR its addon children).
  const r = await pool.query(
    `UPDATE project_items SET deleted_at = NOW()
      WHERE project_id = $1 AND deleted_at IS NULL
        AND (id = $2 OR (parent_id = $2 AND kind = 'addon')) RETURNING id`,
    [projectId, lineId]
  );
  return r.rows.length > 0;
}

/** pV2-INVITE-SUPPLIER-01 — the project's category BUCKETS (project_categories
 *  rows; id = the bucket id lines group on) for the invite dialog's Category
 *  picker. Own-org only (null = not the org's project). */
async function listProjectCategories(orgId, projectId) {
  const owns = await pool.query(
    `SELECT 1 FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
    [projectId, orgId]
  );
  if (!owns.rows.length) return null;
  // Every top-level catalogue category (Liam 2026-11-10: don't restrict the
  // picker to the project's sections), with the project's bucket id when it
  // already has one (id NULL = not in the project yet → ensureProjectCategory).
  // Unnamed custom buckets (category_id NULL) aren't offered.
  const r = await pool.query(
    `SELECT pc.id, c.id AS catalogue_id, c.name, c.icon_name
       FROM categories c
       LEFT JOIN project_categories pc
              ON pc.category_id = c.id AND pc.project_id = $1 AND pc.deleted_at IS NULL
      WHERE c.parent_id IS NULL AND c.deleted_at IS NULL
      ORDER BY c.sort_order NULLS LAST, c.name`,
    [projectId]
  );
  return r.rows.map((x) => ({ id: x.id || null, catalogueId: x.catalogue_id, name: x.name, iconName: x.icon_name || null }));
}

/** Add a catalogue category to the project as a section (idempotent) and
 *  return its bucket — the invite dialog's pick of a category the project
 *  doesn't have yet. Null = not the org's project; 400 = unknown category. */
async function ensureProjectCategory(orgId, projectId, catalogueId) {
  return withTransaction(async (client) => {
    const owns = await client.query(
      `SELECT 1 FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
      [projectId, orgId]
    );
    if (!owns.rows.length) return null;
    const cat = await client.query(
      `SELECT id, name, icon_name FROM categories WHERE id = $1 AND parent_id IS NULL AND deleted_at IS NULL`,
      [catalogueId]
    );
    if (!cat.rows.length) throw httpErr('Unknown category', 400);
    const id = await resolveProjectCategory(client, projectId, catalogueId);
    return { id, catalogueId, name: cat.rows[0].name, iconName: cat.rows[0].icon_name || null };
  });
}

module.exports = {
  listProjectCategories, ensureProjectCategory,
  listItems, getEstimate, listBallparkTotals, addItem, addCustomItem, setLineExtras,
  updateItem, updateLineDetails, setQuoteDescription, removeItem,
  lineById, lineByIdForProvider, linesByIdsForProvider, toQuoteLine,
};
