// pV2-PROJECTS-01 — projects domain service (route handlers stay thin;
// SQL lives here). The v2 surface is org-scoped: callers ALWAYS pass
// req.user.org_id (never client-supplied).
//
// REBUILD (projects slice S1): status is now a plain TEXT column governed
// by the `project_status` codelist (draft/active/completed/archived),
// validated app-side. The v1 `statuses` table + `status_id` dual-write is
// GONE (no `statuses` table on the rebuilt schema) — writers set `status`
// text directly. buyer/cover fold into the `client` / `cover` jsonb bags;
// budget + rate overrides live on the `project_settings` satellite
// (NULL = inherit the org default). Line cluster (project_items /
// project_item_quotes), messaging and project_documents/_media are S2–S4,
// so the quote/estimate/item functions below are DORMANT (their routes are
// unwired) and read null/[] defaults until their tables land.

const pool = require('../db/pool');
const { withTransaction } = require('../db/with-transaction');
const matching = require('./matching.service'); // BE-00112 — matcher split out
const projectLines = require('./project-line.service'); // S2 line layer (no back-require → no cycle)
const { computeEstimate } = require('./estimate');
const { lineTotalSql, isDeclinedSql, notDeclinedSql } = require('./line-total.util');

/** The project_status codelist default — used when a code is unknown/absent. */
const DEFAULT_STATUS = 'draft';

/** DORMANT SHIM (rebuild): the v1 `statuses`/`status_id` dual-model is retired —
 *  status is a TEXT codelist code now. This no-DB shim preserves the export so
 *  the still-dormant S3 inbox.service require-surface stays intact until that
 *  slice is ported; it never touches a `statuses` table (there isn't one).
 *  statusId is always null (the column is gone). */
async function resolveStatus(code) {
  return { status: code || DEFAULT_STATUS, statusId: null };
}

// DORMANT (S2): per-line total SQL — still referenced by the dormant
// getEstimate below. Inert until project_items lands.
const LINE_TOTAL_SQL = lineTotalSql({ current: 'pi.price_current', base: 'pi.base_price', flat: true });

/** Card-shaped projection for the v2 list (PROJECTS-01). org-scoped; excludes
 *  soft-deleted. REBUILD: cover/client fields read from the `cover`/`client`
 *  jsonb bags; `ballparkCost`/`supplierCount` are S2 (project_items) → null/0
 *  until that slice lands. client_name is the queried column (no clients join). */
const LIST_SELECT = `
  SELECT p.id, p.name, p.ref, p.status,
         p.cover, p.icon_name, p.icon_color,
         p.client_name, p.client,
         p.currency, p.venue_name, p.guest_count,
         p.created_at, p.updated_at
    FROM projects p
   WHERE p.org_id = $1 AND p.deleted_at IS NULL
   ORDER BY p.created_at DESC`;

function toCard(row) {
  const cover = row.cover || {};
  const client = row.client || {};
  return {
    id: row.id,
    name: row.name, // event_name dropped in the rebuild — name is the title
    ref: row.ref,
    status: row.status ?? DEFAULT_STATUS,
    coverUrl: cover.imageUrl ?? null,
    coverFocalX: cover.focalX ?? 50,
    coverFocalY: cover.focalY ?? 50,
    iconName: row.icon_name ?? null,
    iconColor: row.icon_color ?? null,
    unsplashPhotographerName: cover.unsplashPhotographerName ?? null,
    unsplashPhotoUrl: cover.unsplashPhotoUrl ?? null,
    clientName: row.client_name ?? null,
    clientLogoUrl: client.logoUrl ?? null,
    // S2 (project_items): the live quote total + supplier fan-out don't exist
    // yet — null reads as "no estimate", 0 as "no suppliers".
    ballparkCost: null,
    currency: row.currency ?? 'GBP',
    supplierCount: 0,
    location: row.venue_name ?? null, // venue_city dropped in the rebuild
    guestCount: row.guest_count ?? null,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

/** Every non-deleted project for the org, newest first, as list cards. The
 *  card's `ballparkCost` = the project's estimate `projectTotal` (S2), batched in
 *  ONE query (project-line.service.listBallparkTotals — no N+1) and REUSING the
 *  estimate cascade, so a card equals its detail hero exactly; NULL (no lines)
 *  renders as "—". */
async function listForOrg(orgId) {
  const [r, totals] = await Promise.all([
    pool.query(LIST_SELECT, [orgId]),
    projectLines.listBallparkTotals(orgId),
  ]);
  return r.rows.map((row) => {
    const card = toCard(row);
    if (totals.has(row.id)) card.ballparkCost = totals.get(row.id);
    return card;
  });
}

/** Distinct client names this org has used across its projects — feeds the
 *  About Project client type-ahead (self-populating, no codelist). */
async function listClientNames(orgId) {
  const r = await pool.query(
    `SELECT DISTINCT client_name
       FROM projects
      WHERE org_id = $1 AND deleted_at IS NULL AND NULLIF(TRIM(client_name), '') IS NOT NULL
      ORDER BY client_name ASC`,
    [orgId]
  );
  return r.rows.map((x) => x.client_name);
}

/** The full editable detail projection (PROJECTS-02 — Project Details tab). */
// REBUILD: buyer folds into the `client` jsonb (companyNumber/logoUrl/address),
// cover into the `cover` jsonb (imageUrl/focalX/focalY/unsplash*), budget + rate
// overrides come from the `project_settings` LEFT JOIN (null = inherit org
// default). quote_*/sow_*/images belong to project_documents/project_media
// (S4/not-built) → steady DEFAULTS here, no column reads. totalBallparkCost is
// computed from the line cluster (S2) → null for now. The API field names are
// unchanged so the client types/consumers port without edits.
function toDetail(row) {
  const cover = row.cover || {};
  const client = row.client || {};
  const num = (v) => (v == null ? null : Number(v));
  return {
    id: row.id,
    ref: row.ref,
    name: row.name,
    status: row.status ?? DEFAULT_STATUS,
    description: row.description,
    eventType: row.event_type,
    eventDate: row.event_date,
    venueName: row.venue_name,
    venueCity: null, // dropped in the rebuild (kept null for client back-compat)
    venueAddress: null, // venue_address_id → addresses wiring is FR-00239 (deferred)
    guestCount: row.guest_count,
    durationDays: row.duration_days,
    // project_settings (null = inherit org default via COALESCE at read-time; S2).
    projectBudget: num(row.project_budget),
    currency: row.currency ?? 'GBP',
    tier: row.tier,
    defaultMarginPct: num(row.margin_pct),
    defaultContingencyPct: num(row.contingency_pct),
    defaultInsurancePct: num(row.insurance_pct),
    defaultVatPct: num(row.vat_pct),
    // Quote document options → project_documents (S4, not built) — defaults.
    quoteThemeMode: null,
    quoteThemeColor: null,
    quoteFooter: null,
    quoteShowCreated: false,
    quoteShowVatNote: true,
    quoteShowPageNumbers: false,
    quoteShowItemDesc: true,
    quoteShowOverview: true,
    quoteShowSummary: true,
    quoteShowRef: true,
    quoteShowAddress: true,
    eventName: row.name, // event_name dropped → mirror name (client back-compat)
    clientName: row.client_name ?? null,
    clientCompanyNumber: client.companyNumber ?? null,
    clientAddress: client.address ?? null,
    // SOW content → project_documents (S4, not built) — defaults.
    sowTimeline: null,
    sowPaymentTerms: null,
    sowSpecialTerms: null,
    coverUrl: cover.imageUrl ?? null,
    coverFocalX: cover.focalX ?? 50,
    coverFocalY: cover.focalY ?? 50,
    clientLogoUrl: client.logoUrl ?? null,
    cardColor: null, // dropped in the rebuild
    iconName: row.icon_name ?? null,
    iconColor: row.icon_color ?? null,
    unsplashPhotographerName: cover.unsplashPhotographerName ?? null,
    unsplashPhotoUrl: cover.unsplashPhotoUrl ?? null,
    images: [], // gallery → project_media (not built)
    totalBallparkCost: null, // computed from the line cluster (S2)
    createdAt: row.created_at,
  };
}

/** One project by id, scoped to the org (JWT). Null when not found / not
 *  this org / soft-deleted — the route turns that into a 404. REBUILD:
 *  client_name is a plain column (clients table retired); budget + rate
 *  overrides come from the project_settings 1:1 satellite. */
async function getDetail(orgId, idOrRef) {
  // EP-00021 — the URL carries a human ref (e.g. "WA-001") OR the UUID; resolve
  // either. p.id::text avoids a uuid=text cast and never matches a ref; refs are
  // never UUID-shaped so the two branches don't collide. Still org-scoped.
  const r = await pool.query(
    `SELECT p.*,
            ps.project_budget, ps.margin_pct, ps.contingency_pct,
            ps.vat_pct, ps.insurance_pct
       FROM projects p
       LEFT JOIN project_settings ps ON ps.project_id = p.id
      WHERE (p.id::text = $1 OR p.ref = $1) AND p.org_id = $2 AND p.deleted_at IS NULL`,
    [idOrRef, orgId]
  );
  return r.rows.length ? toDetail(r.rows[0]) : null;
}

// Editable PUT maps — code↔column kept explicit so a stray body key can never
// reach SQL. REBUILD splits the writes by their destination: plain `projects`
// columns, the `cover`/`client` jsonb bags, and the `project_settings`
// satellite. Keys no longer backed by a column (venueCity, cardColor, images,
// venueAddress, quote_*, sow_*) are intentionally absent → silently ignored
// (their tables/columns are S4/not-built; the client may still send them).
const PROJECT_COLS = {
  name: 'name',
  description: 'description',
  eventType: 'event_type',
  eventDate: 'event_date',
  venueName: 'venue_name',
  guestCount: 'guest_count',
  durationDays: 'duration_days',
  clientName: 'client_name',
  currency: 'currency',
  tier: 'tier',
  status: 'status',
  iconName: 'icon_name',
  iconColor: 'icon_color',
};
// patch key → key inside the `cover` jsonb bag.
const COVER_KEYS = {
  coverImageUrl: 'imageUrl',
  coverFocalX: 'focalX',
  coverFocalY: 'focalY',
  unsplashPhotographerName: 'unsplashPhotographerName',
  unsplashPhotoUrl: 'unsplashPhotoUrl',
};
// patch key → key inside the `client` jsonb bag.
const CLIENT_KEYS = {
  clientLogoUrl: 'logoUrl',
  clientCompanyNumber: 'companyNumber',
  clientAddress: 'address',
};
// patch key → project_settings column (null = inherit the org default).
const SETTINGS_COLS = {
  projectBudget: 'project_budget',
  defaultMarginPct: 'margin_pct',
  defaultContingencyPct: 'contingency_pct',
  defaultInsurancePct: 'insurance_pct',
  defaultVatPct: 'vat_pct',
};

/** Partial update, org-scoped. REBUILD: status is a TEXT codelist code (no
 *  dual-write). The projects columns, the cover/client jsonb merges, and the
 *  project_settings upsert are ONE transaction (Rule 1 — multi-write). Returns
 *  the fresh detail, or null if the row isn't this org's. */
async function updateDetail(orgId, id, patch) {
  const found = await withTransaction(async (client) => {
    // Lock the row + read the current jsonb bags to merge into (ownership gate).
    const cur = await client.query(
      `SELECT cover, client FROM projects
        WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL
        FOR UPDATE`,
      [id, orgId]
    );
    if (!cur.rows.length) return false;
    const cover = { ...(cur.rows[0].cover || {}) };
    const clientBag = { ...(cur.rows[0].client || {}) };

    const sets = [];
    const vals = [];
    for (const [key, col] of Object.entries(PROJECT_COLS)) {
      if (patch[key] !== undefined) {
        vals.push(key === 'status' ? (patch.status || DEFAULT_STATUS) : patch[key]);
        sets.push(`${col} = $${vals.length}`);
      }
    }
    let coverTouched = false;
    for (const [key, ck] of Object.entries(COVER_KEYS)) {
      if (patch[key] !== undefined) { cover[ck] = patch[key]; coverTouched = true; }
    }
    if (coverTouched) { vals.push(JSON.stringify(cover)); sets.push(`cover = $${vals.length}::jsonb`); }
    let clientTouched = false;
    for (const [key, ck] of Object.entries(CLIENT_KEYS)) {
      if (patch[key] !== undefined) { clientBag[ck] = patch[key]; clientTouched = true; }
    }
    if (clientTouched) { vals.push(JSON.stringify(clientBag)); sets.push(`client = $${vals.length}::jsonb`); }

    if (sets.length) {
      vals.push(id);
      vals.push(orgId);
      await client.query(
        `UPDATE projects SET ${sets.join(', ')}, updated_at = NOW()
          WHERE id = $${vals.length - 1} AND org_id = $${vals.length} AND deleted_at IS NULL`,
        vals
      );
    }

    // project_settings upsert — only when a settings field is in the patch.
    const sCols = [];
    const sVals = [id];
    for (const [key, col] of Object.entries(SETTINGS_COLS)) {
      if (patch[key] !== undefined) { sVals.push(patch[key]); sCols.push(col); }
    }
    if (sCols.length) {
      const insCols = sCols.join(', ');
      const insPlace = sCols.map((_, i) => `$${i + 2}`).join(', ');
      const upd = sCols.map((c) => `${c} = EXCLUDED.${c}`).join(', ');
      await client.query(
        `INSERT INTO project_settings (project_id, ${insCols})
         VALUES ($1, ${insPlace})
         ON CONFLICT (project_id) DO UPDATE SET ${upd}, updated_at = NOW()`,
        sVals
      );
    }
    return true;
  });
  // Re-fetch AFTER commit so the projection reflects the jsonb merge + settings.
  return found ? getDetail(orgId, id) : null;
}

/** AI_TO_DB maps the parser's category slugs → catalogue category NAMES.
 *  Shared by the create-from-brief scaffold and the dormant recommend() below.
 *  Defined here so create() can reference it; recommend() reuses the same map. */
// REBUILD: map the parser's category slugs → the rebuild catalogue's top-level
// category NAMES (dev/preview seed: AV, Catering, Floristry, Furniture, Graphics,
// Prop Hire, Set Build, Venues). Slugs with no rebuild equivalent (photography,
// staffing, h-and-s, logistics, entertainment, lighting) resolve to null → a
// custom/uncategorised bucket, until those categories are seeded.
const AI_TO_DB = {
  'set-build': 'Set Build',
  print: 'Graphics',
  av: 'AV',
  floral: 'Floristry',
  venues: 'Venues',
  catering: 'Catering',
  furniture: 'Furniture',
  'prop-hire': 'Prop Hire',
};

/** Scaffold the per-category buckets from the AI-parsed brief (REBUILD: the
 *  spine of the create flow). Each parsed category → one project_categories row:
 *  category_id resolved via AI_TO_DB (null = custom/uncategorised bucket),
 *  requirement_brief seeded from the AI oneLiner (the SSOT per-category brief),
 *  the raw AI payload archived in match_result_json. Runs inside create()'s
 *  transaction (the same `client`). ON CONFLICT no-ops a repeat (project,
 *  category) — NULL category_ids are distinct so multiple custom buckets are
 *  allowed. */
async function scaffoldCategories(client, projectId, parsedBrief) {
  const cats = Array.isArray(parsedBrief?.categories) ? parsedBrief.categories : [];
  let sort = 0;
  for (const c of cats) {
    if (!c || typeof c !== 'object') continue;
    const dbName = AI_TO_DB[c.categoryId];
    let categoryId = null;
    if (dbName) {
      // REBUILD: categories are catalogue-only now (the `namespace` column was
      // dropped) — a top-level category is simply parent_id IS NULL.
      const catRow = await client.query(
        `SELECT id FROM categories
          WHERE name = $1 AND parent_id IS NULL AND deleted_at IS NULL
          LIMIT 1`,
        [dbName]
      );
      categoryId = catRow.rows[0]?.id ?? null;
    }
    const brief = (c.oneLiner || c.categoryLabel || dbName || '').toString().trim() || null;
    await client.query(
      `INSERT INTO project_categories
         (project_id, category_id, requirement_brief, match_result_json, sort_order, status)
       VALUES ($1, $2, $3, $4::jsonb, $5, 'draft')
       ON CONFLICT (project_id, category_id) WHERE deleted_at IS NULL DO NOTHING`,
      [projectId, categoryId, brief, JSON.stringify(c), sort]
    );
    sort += 1;
  }
}

/** Create a project from an AI-parsed brief. orgId is the JWT org (never
 *  client). Atomic (Rule 1): the org ref-counter bump, the project insert, the
 *  project_settings row, and the project_categories scaffold are ONE
 *  transaction. REBUILD: status is TEXT ('draft'); rate overrides are NOT copied
 *  at create — project_settings starts all-NULL (null = inherit the org default
 *  via COALESCE at read-time). Returns the new project's list-card shape. */
async function create(orgId, data) {
  const name = (data.name && data.name.trim()) || 'Untitled project';

  return withTransaction(async (client) => {
    // Atomic ref allocation — UPDATE…RETURNING ticks the org counter and hands
    // back the prefix (+ the org's default currency) in one statement.
    const counter = await client.query(
      `UPDATE orgs SET ref_counter = COALESCE(ref_counter, 0) + 1
        WHERE id = $1
        RETURNING ref_prefix, ref_counter, name, default_currency`,
      [orgId]
    );
    let ref = null;
    let orgCurrency = null;
    if (counter.rows.length) {
      const row = counter.rows[0];
      const prefix =
        (row.ref_prefix || '').trim() ||
        ((row.name || 'BP').replace(/[^A-Za-z]/g, '').slice(0, 2) || 'BP').toUpperCase();
      ref = `${prefix.toUpperCase()}-${String(row.ref_counter).padStart(3, '0')}`;
      orgCurrency = row.default_currency || null;
    }
    // A caller-supplied ref wins over the auto-assigned one; blank → automagic.
    // (The counter still ticks so the auto sequence stays gap-tolerant/unique.)
    const customRef = data.ref && String(data.ref).trim();
    if (customRef) ref = customRef;
    const currency = data.currency || orgCurrency || 'GBP';

    const r = await client.query(
      `INSERT INTO projects (
         org_id, name, description, event_type, event_date,
         venue_name, guest_count, duration_days,
         tier, currency, raw_brief_text, parsed_brief_json,
         status, ref
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING *`,
      [
        orgId,
        name,
        data.description ?? null,
        data.eventType ?? null,
        data.eventDate ?? null,
        data.venueName ?? null,
        data.guestCount ?? null,
        data.durationDays ?? null,
        data.tier ?? null,
        currency,
        data.rawBriefText ?? null,
        data.parsedBrief ? JSON.stringify(data.parsedBrief) : null,
        DEFAULT_STATUS,
        ref,
      ]
    );
    const project = r.rows[0];

    // 1:1 settings satellite — all-NULL rates (null = inherit the org default).
    await client.query(
      `INSERT INTO project_settings (project_id) VALUES ($1)`,
      [project.id]
    );

    // Per-category brief buckets from the parsed brief (the structured brief).
    await scaffoldCategories(client, project.id, data.parsedBrief);

    return toCard(project);
  });
}

/** The ref the NEXT create would auto-assign for this org — a read-only
 *  preview (no counter bump), so the New Project form can show + let the user
 *  override it. Mirrors create()'s prefix/format. The real value is still
 *  allocated atomically at create; if two creates race, one gets the next
 *  number — the preview is a proposal, not a reservation. */
async function previewNextRef(orgId) {
  const { rows } = await pool.query(
    `SELECT ref_prefix, ref_counter, name FROM orgs WHERE id = $1`,
    [orgId]
  );
  if (!rows.length) return null;
  const row = rows[0];
  const prefix =
    (row.ref_prefix || '').trim() ||
    ((row.name || 'BP').replace(/[^A-Za-z]/g, '').slice(0, 2) || 'BP').toUpperCase();
  const next = Number(row.ref_counter || 0) + 1;
  return `${prefix.toUpperCase()}-${String(next).padStart(3, '0')}`;
}

/** S1 STUB: the zeroed estimate breakdown for a project with no line cluster
 *  (project_items is S2). Runs the canonical cascade on a £0 subtotal so the
 *  shape matches the real getEstimate exactly — the estimate/marketplace
 *  surfaces degrade quietly to £0 instead of 404-ing. TODO(S2): replace the
 *  stub route with the real getEstimate once the line cluster lands. */
function emptyEstimate() {
  return computeEstimate(0, {
    feesSubtotal: 0,
    contingencyPct: null,
    insurancePct: null,
    marginPct: null,
  });
}

// ── Project Quote (PROJECTS-02 slice 2) ──────────────────────────────────
// Minimal add/remove against project_items (the full QuoteService — totals,
// pricing, checkout — lands in 06f). Every op is org-scoped via a join to
// projects (the project must be the caller's, JWT org).

function toQuoteLine(row) {
  return {
    id: row.id, // project_items row id
    isCustom: row.is_custom ?? false, // pV2-CUSTOMS-01: no catalogue backing
    itemId: row.item_id,
    name: row.name,
    description: row.description ?? null,
    basePrice: row.base_price === null ? null : Number(row.base_price),
    // BE-00105 — live volume tiers ([{min,max,price}], max null = open top).
    // pV2-PRICING-SSOT-01: the shared pricing module applies these ONLY on an
    // un-negotiated line (see `negotiated`).
    priceTiers: row.price_tiers ?? null,
    // pV2-PRICING-SSOT-01 — negotiated flag + flat override for the shared module.
    negotiated: !!row.negotiated,
    flatTotal: row.flat_total == null ? null : Number(row.flat_total),
    // Installed-price extras (from the catalogue item) — drive the Final
    // Quote's Install / Deliverable toggle (pV2-FINAL-01).
    installCost: row.install_cost == null ? null : Number(row.install_cost),
    installDescription: row.install_description ?? null,
    installUnit: row.install_unit ?? null, // per_order | per_item | percentage (null = per_item)
    // Persisted Install choice: null = default (on when there's an install
    // cost), true/false = explicit (pV2-CART-01).
    installed: row.installed ?? null,
    unit: row.unit,
    imageUrl: row.image_url,
    quantity: Number(row.quantity ?? 1),
    // pV2-STORE-QTY-TIME-01 — HOW LONG (duration) for a `time` line; null ⇒ 1.
    periods: row.periods == null ? null : Number(row.periods),
    // Category (joined via the live item) — the Estimate tab groups by it,
    // and the category card uses its cover image else its Lucide icon.
    categoryId: row.category_id ?? null,
    categoryName: row.category_name ?? null,
    categoryIconName: row.category_icon_name || null,
    categoryCoverUrl: row.category_cover_url || null, // '' → null (clean contract)
    // Supplier the item comes from (catalogue owner) + coarse send-state.
    supplierId: row.supplier_id ?? null,
    supplierName: row.supplier_name ?? null,
    supplierCity: row.supplier_city ?? null,
    supplierCurrency: row.supplier_currency ?? null,
    status: quoteStatus(row.sent_status),
    // The original library item (the request) — the inbox brief renders this
    // instead of the (possibly-revised) line. null fields for custom lines.
    libName: row.lib_name ?? null,
    libDescription: row.lib_description ?? null,
    libBasePrice: row.lib_base_price == null ? null : Number(row.lib_base_price),
    libServices: row.lib_install_description ?? null,
    libImageUrl: row.lib_image_url ?? null,
    hasOptions: row.has_options ?? false,
    // pV2-BUILDUP-03 — set when this line is a picked option of another line;
    // the Final Quote nests it under that parent + lists it in the item card.
    optionOfLineId: row.option_of_line_id ?? null,
    // pV2-BUILDUP-04 — the line's extras (child component names), name-only.
    extras: row.extra_names ?? [],
    // pV2-PREVIEW-01 — the line's components (name/qty/unit/included) for the
    // derived Itemized table (the item leads, then its included components).
    components: row.component_items ?? [],
    // pV2-BUILDUP-04 — the line's Details free-text (markdown).
    details: row.details ?? null,
    // pV2-BUILDUP-04 — the AGENT's client-facing line description (what prints on
    // the Quote document). Agent-owned on any line; defaults to the supplier text.
    quoteDescription: row.quote_description ?? null,
    // pV2-STORE-VARIANTS-UPCHARGE-01 — the chosen variant ({values, upcharge, label}).
    // `label` shows under the item name; `upcharge` feeds the client line-total.
    variant: row.variant ?? null,
  };
}

/** One quote line WITH its joined category, by project_items id. Works on a
 *  pool or a transaction client. Returns the category-complete line so the
 *  add/patch responses group correctly (no "Uncategorised" until refresh). */
// Category is SNAPSHOT (pi.category_id, frozen at add) so a line stays in the
// category it was added under even if the item is later recategorised; the
// NAME/visuals live-join from categories so a category RENAME still
// propagates. (Relies on categories being soft-delete-only.)
const QUOTE_LINE_JOIN = `
  SELECT pi.id, pi.item_id, pi.name,
         -- Prefer the snapshot description, else the live catalogue item's
         -- (project_items.description is often empty; the preview needs one).
         COALESCE(pi.description, i.description) AS description,
         -- CURRENT per-unit price + install (pV2-UNIFY-01 QC): a negotiated line
         -- reads price_current / its install override; else the original
         -- base_price / catalogue install. So the quote card matches the inbox.
         COALESCE(pi.price_current, pi.base_price)  AS base_price,
         -- pV2-PRICING-SSOT-01 — base_price above is the RESOLVED guide/negotiated
         -- per-unit; the negotiated flag tells the client that resolution was a
         -- human rate (price_current) so the shared pricing module suppresses
         -- list tiers (Part A 2a). flat_total = the per-line flat override
         -- (honoured on the estimate/cart surface).
         (pi.price_current IS NOT NULL) AS negotiated,
         pi.flat_total,
         pi.unit, pi.image_url, pi.quantity,
         -- pV2-STORE-QTY-TIME-01 -- HOW LONG (duration) for a time line; NULL maps to 1.
         -- quantity above is HOW MANY (the count); the SSOT multiplies
         -- rate x quantity x COALESCE(periods, 1) (line-total.util.js reads pi.periods).
         pi.periods,
         pi.option_of_line_id, pi.details, pi.quote_description,
         pi.installed, pi.logical_line_id, pi.created_at, pi.is_custom,
         pi.category_id, c.name AS category_name,
         c.icon_name AS category_icon_name, c.cover_image_url AS category_cover_url,
         COALESCE(pi.install_cost, i.install_cost)  AS install_cost,
         -- Prefer the supplier's edited Services (Customize) over the catalogue's.
         COALESCE(pi.install_description, i.install_description) AS install_description,
         COALESCE(pi.install_unit, i.install_unit)  AS install_unit,
         -- The ORIGINAL library item (item_id), unmodified — the inbox brief
         -- renders THIS (the request) while the New-Cost card renders the line.
         i.name AS lib_name, i.description AS lib_description,
         i.base_price AS lib_base_price, i.install_description AS lib_install_description,
         i.image_url AS lib_image_url,
         -- BE-00105 — the live catalogue item's volume price tiers, so the CLIENT
         -- line-total (quote-line.util lineCost/unitPrice) can pick the tier by
         -- qty exactly as the server line-total.util.js does. Live (i.attributes),
         -- not snapshotted, matching the SQL tier read. Null for custom lines.
         i.attributes -> 'price_tiers' AS price_tiers,
         -- pV2-STORE-VARIANTS-UPCHARGE-01 — the chosen variant on THIS line
         -- ({values, upcharge, label}); drives the line's per-unit upcharge (SSOT)
         -- + the "Ivory · Bedazzled" label in the cart/quote.
         pi.variant,
         -- pV2-BUILDUP-03 — does the catalogue item carry options (child items)?
         -- Drives the Final Quote "Options" button.
         EXISTS (SELECT 1 FROM items ci WHERE ci.parent_item_id = pi.item_id AND ci.deleted_at IS NULL) AS has_options,
         -- pV2-BUILDUP-04 — the line's "extras" = its child component names, so
         -- the inbox card can list them read-only without a second fetch.
         (SELECT array_agg(ch.name ORDER BY ch.created_at)
            FROM project_items ch WHERE ch.parent_id = pi.id AND ch.deleted_at IS NULL) AS extra_names,
         -- pV2-PREVIEW-01 — the child components as structured rows (name/qty/unit
         -- + included) for the derived Itemized table.
         (SELECT json_agg(json_build_object(
              'name', ch.name, 'quantity', ch.quantity, 'unit', ch.unit,
              'included', ch.selection_type = 'selected'
            ) ORDER BY ch.created_at)
            FROM project_items ch WHERE ch.parent_id = pi.id AND ch.deleted_at IS NULL) AS component_items,
         -- Supplier (pV2-UNIFY-01a): the ASKED supplier (supplier_org_id) once
         -- sent — the source of truth for who's quoting THIS row; pre-send it's
         -- NULL so we fall back to the item's catalogue owner (the default the
         -- cart cat card shows, "N items from <supplier>").
         -- supplier_id is the LOGIC field (outreach / Message Suppliers / Explore
         -- More): the asked supplier, else the catalogue owner, else NULL for an
         -- agent's own custom line (no supplier to message). The NAME falls back
         -- to the project's agency so the card still reads "<Agency>", not blank.
         COALESCE(pi.supplier_org_id, i.org_id) AS supplier_id,
         COALESCE(o.name, ao.name) AS supplier_name,
         COALESCE(o.city, ao.city) AS supplier_city,
         COALESCE(o.default_currency, ao.default_currency) AS supplier_currency,
         -- Send-state: the line's negotiation status, now on project_items
         -- itself (pV2-UNIFY-01). NULL = never sent = still in the cart.
         -- Drives the cart/final split + the per-item badge (pV2-CART-01).
         pi.status AS sent_status
    FROM project_items pi
    LEFT JOIN categories c ON c.id = pi.category_id
    LEFT JOIN items i ON i.id = pi.item_id
    LEFT JOIN orgs o ON o.id = COALESCE(pi.supplier_org_id, i.org_id)
    LEFT JOIN projects pr ON pr.id = pi.project_id
    LEFT JOIN orgs ao ON ao.id = pr.org_id`;

/** Collapse a message_item send-status into the quote line's coarse status:
 *  to_send (never sent) → out_for_quote → quoted → booked / declined. */
function quoteStatus(sentStatus) {
  if (!sentStatus) return 'to_send';
  if (sentStatus === 'brief_sent' || sentStatus === 'holding') return 'out_for_quote';
  if (sentStatus === 'accepted' || sentStatus === 'booked') return 'booked';
  if (String(sentStatus).startsWith('declined')) return 'declined';
  return 'quoted'; // quoted / adjusted_by_supplier / adjusted_by_agent
}

async function lineById(db, id) {
  const r = await db.query(`${QUOTE_LINE_JOIN} WHERE pi.id = $1`, [id]);
  return r.rows.length ? toQuoteLine(r.rows[0]) : null;
}

/** Batch of quote lines by project_items row id → Map<id, QuoteLine>. Keyed on
 *  the ROW id (not logical_line_id) so each per-supplier line resolves to its
 *  own QuoteLine — the inbox reuses this to render the SAME card the Final
 *  Quote shows under a message (pV2-INBOX-05). */
async function linesByIds(db, ids) {
  const map = new Map();
  if (!ids.length) return map;
  const r = await db.query(`${QUOTE_LINE_JOIN} WHERE pi.id = ANY($1::uuid[])`, [ids]);
  for (const row of r.rows) map.set(row.id, toQuoteLine(row));
  return map;
}

/** The project's quote lines (snapshot fields on project_items). Returns
 *  null if the project isn't the org's (→ 404). */
async function listItems(orgId, projectId) {
  const owns = await pool.query(
    `SELECT 1 FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
    [projectId, orgId]
  );
  if (!owns.rows.length) return null;
  // pV2-UNIFY-01a: the Cart / Final Quote show ONE entry per logical line even
  // when it fanned out to N supplier rows — pick the accepted/booked row if any
  // (its negotiated price/supplier), else the canonical row. The inbox is where
  // the per-supplier rows are shown separately.
  const r = await pool.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (sub.logical_line_id) sub.*
         FROM (${QUOTE_LINE_JOIN}
                -- parent_id IS NULL: child components (the private cost buildup)
                -- never surface as quote lines (pV2-BUILDUP-02).
                WHERE pi.project_id = $1 AND pi.deleted_at IS NULL AND pi.parent_id IS NULL) sub
        ORDER BY sub.logical_line_id,
                 (sub.sent_status IN ('accepted','booked')) DESC NULLS LAST,
                 -- Declined rows sort LAST so this pick lands on the same row
                 -- getEstimate/LIST_SELECT count (they filter declined out
                 -- entirely). We must NOT filter here — a declined line still has
                 -- to LIST with its pill — so we de-prioritise instead. Without
                 -- this, a logical line fanned out to two suppliers (one declined,
                 -- one live) could list the declined row at £0 while the banner
                 -- counted the live row (audit 2026-07-17 B2).
                 ${isDeclinedSql('sub.sent_status')} ASC,
                 sub.created_at ASC, sub.id
     ) picked
     ORDER BY picked.category_name NULLS LAST, picked.created_at ASC`,
    [projectId]
  );
  return r.rows.map(toQuoteLine);
}

/** The project's estimate breakdown — the SINGLE server-computed cascade the
 *  Estimate tab consumes (it no longer recomputes client-side). Subtotal is
 *  the live SUM of qty × (base + install) over the quote's items — install is
 *  included by default ("assume installed"); `uninstalledItemIds` are the
 *  lines the agent opted out of install on (Estimate tab checkboxes). Run
 *  through the one cascade (services/estimate.js) with the project's rates.
 *  Returns null if the project isn't the org's (→ 404). */
async function getEstimate(orgId, projectId, scope = 'all') {
  const cartOnly = scope === 'cart';
  const r = await pool.query(
    `SELECT p.default_contingency_pct, p.default_insurance_pct, p.default_margin_pct,
            -- pV2-BUILDUP-04: split HARD costs (categorised supplier lines) from
            -- FEES (the agent's own uncategorised lines) — margin marks up hard
            -- costs only; fees are added flat.
            sub.hard_subtotal, sub.fees_subtotal
       FROM projects p,
       LATERAL (
         SELECT COALESCE(SUM(lt) FILTER (WHERE cat_id IS NOT NULL), 0) AS hard_subtotal,
                COALESCE(SUM(lt) FILTER (WHERE cat_id IS NULL), 0)     AS fees_subtotal
           FROM (
             -- pV2-UNIFY-01a: ONE row per logical_line_id — the accepted/booked
             -- row if any (its price_current), else the canonical (base_price).
             SELECT DISTINCT ON (pi.logical_line_id) (${LINE_TOTAL_SQL}) AS lt, pi.category_id AS cat_id
               FROM project_items pi
               LEFT JOIN items i ON i.id = pi.item_id
              WHERE pi.project_id = p.id AND pi.deleted_at IS NULL
                AND pi.parent_id IS NULL             -- no private buildup children
                AND ($3 = false OR pi.status IS NULL) -- cart scope = still-in-cart
                AND ${notDeclinedSql()}              -- declined lines don't count
              ORDER BY pi.logical_line_id,
                       (pi.status IN ('accepted','booked')) DESC NULLS LAST,
                       pi.created_at ASC, pi.id
           ) x
       ) sub
      WHERE p.id = $1 AND p.org_id = $2 AND p.deleted_at IS NULL`,
    [projectId, orgId, cartOnly]
  );
  if (!r.rows.length) return null;
  const row = r.rows[0];
  return computeEstimate(row.hard_subtotal, {
    feesSubtotal: row.fees_subtotal,
    contingencyPct: row.default_contingency_pct,
    insurancePct: row.default_insurance_pct,
    marginPct: row.default_margin_pct,
  });
}

/** pV2-QUANTITY-01 — smart auto-fill: the item's unit can map (via the
 *  item_unit codelist's auto_fill_field) to a project field, so adding it
 *  seeds a sensible default quantity (per-head → guest_count, per-day →
 *  duration_days). Falls back to 1 when there's no mapping or the project
 *  field is unset. Always ≥ 1. The user overrides via the qty input. */
async function defaultQuantity(client, unit, serves, project) {
  // Pack size wins: a platter that serves 10 → ceil(guests / 10). Needs a
  // guest count; falls back to 1 when the project hasn't set one.
  if (serves && Number(serves) > 0) {
    const g = Number(project.guest_count);
    return Number.isFinite(g) && g >= 1 ? Math.ceil(g / Number(serves)) : 1;
  }
  if (!unit) return 1;
  const m = await client.query(
    `SELECT auto_fill_field FROM shared.reference_codelist_values
      WHERE list_name = 'item_unit' AND code = $1`,
    [unit]
  );
  const field = m.rows[0]?.auto_fill_field;
  if (field === 'guest_count') return toPositiveInt(project.guest_count);
  // pV2-STORE-QTY-TIME-01 — a `time` unit's duration now lives in `periods`, not
  // `quantity`. The COUNT (how many items) defaults to 1; the project's
  // duration_days seeds `periods` instead (see defaultPeriods).
  if (field === 'duration_days') return 1;
  return 1;
}
/** pV2-STORE-QTY-TIME-01 — the default HOW LONG for a line: a `time` unit seeds its
 *  duration from the project's duration_days (else 1); every other unit has no
 *  duration (null ⇒ 1 in the formula). */
async function defaultPeriods(client, unit, project) {
  if (unit !== 'time') return null;
  return toPositiveInt(project.duration_days);
}
function toPositiveInt(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

/** Add an item to the project's quote (idempotent — a live row for the
 *  same item is reused, not duplicated). Snapshots name/price/unit/image
 *  from the catalogue item, and seeds a smart default quantity from the
 *  unit↔project-field mapping. Returns the line, or null if not the org's. */
async function addItem(orgId, projectId, itemId, variant = null, quantity = null, periods = null) {
  // pV2-STORE-VARIANTS-UPCHARGE-01 — normalise the chosen variant to store (or null).
  const variantJson = variant && (variant.label || variant.upcharge || variant.values)
    ? JSON.stringify({ values: variant.values ?? {}, upcharge: Number(variant.upcharge) || 0, label: variant.label ?? null })
    : null;
  return withTransaction(async (client) => {
    const owns = await client.query(
      `SELECT guest_count, duration_days FROM projects
        WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
      [projectId, orgId]
    );
    if (!owns.rows.length) return null;
    // Look at the CANONICAL row for this (project, item) — incl. soft-deleted.
    // supplier_org_id IS NULL excludes the per-supplier fan-out clones
    // (pV2-UNIFY-01a). A previously-removed item is REVIVED, not re-inserted;
    // the partial unique index uq_project_items_canonical (audit M-5) also
    // stops a concurrent double-add from inserting two canonicals.
    const existing = await client.query(
      `SELECT id, deleted_at FROM project_items
        WHERE project_id = $1 AND item_id = $2 AND supplier_org_id IS NULL
        FOR UPDATE`,
      [projectId, itemId]
    );
    if (existing.rows.length && existing.rows[0].deleted_at === null) {
      return lineById(client, existing.rows[0].id); // already live in the quote
    }
    const snap = await client.query(
      `SELECT name, base_price, unit, image_url, serves, category_id FROM items WHERE id = $1 AND deleted_at IS NULL`,
      [itemId]
    );
    if (!snap.rows.length) return null; // unknown item → 404
    const s = snap.rows[0];
    // Explicit quantity from the item dialog wins; else the smart default by unit.
    const qty = quantity != null && quantity >= 1
      ? Math.floor(quantity)
      : await defaultQuantity(client, s.unit, s.serves, owns.rows[0]);
    // pV2-STORE-QTY-TIME-01 — HOW LONG. Explicit duration from the dialog wins;
    // else a `time` line seeds from the project duration (null for non-time units).
    const per = periods != null && periods >= 1
      ? Math.floor(periods)
      : await defaultPeriods(client, s.unit, owns.rows[0]);

    let rowId;
    if (existing.rows.length) {
      // Revive the soft-deleted row: re-snapshot + reset qty/periods/selection.
      const up = await client.query(
        `UPDATE project_items
            SET deleted_at = NULL, deleted_by = NULL, name = $2, base_price = $3, unit = $4,
                image_url = $5, quantity = $6, selection_type = 'selected', category_id = $7,
                variant = $8::jsonb, periods = $9
          WHERE id = $1 RETURNING id`,
        [existing.rows[0].id, s.name, s.base_price, s.unit, s.image_url, qty, s.category_id, variantJson, per]
      );
      rowId = up.rows[0].id;
    } else {
      const ins = await client.query(
        `INSERT INTO project_items (project_id, item_id, name, base_price, unit, image_url, quantity, selection_type, category_id, variant, periods)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'selected', $8, $9::jsonb, $10)
         RETURNING id`,
        [projectId, itemId, s.name, s.base_price, s.unit, s.image_url, qty, s.category_id, variantJson, per]
      );
      rowId = ins.rows[0].id;
    }
    // pV2-UNIFY-01a: a fresh cart line is its own logical line (one supplier
    // group of one until the send fans it out). Seed logical_line_id = id.
    await client.query(
      `UPDATE project_items SET logical_line_id = id WHERE id = $1 AND logical_line_id IS NULL`,
      [rowId]
    );
    return lineById(client, rowId);
  });
}

/** pV2-CUSTOMS-01 — add a custom (ad-hoc) line: a pure project_items row with
 *  NO catalogue backing (item_id NULL, is_custom = true). All the line's data
 *  lives on the row; the estimate reads it directly (no items join). It rides
 *  along in its category's brief like any line, and shows "Custom" where the
 *  supplier chip would be until a supplier quotes it. Cost is optional (NULL =
 *  TBC, contributes £0 until quoted). Returns the line, or null if not the org's. */
async function addCustomItem(orgId, projectId, body) {
  return withTransaction(async (client) => {
    const owns = await client.query(
      `SELECT 1 FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
      [projectId, orgId]
    );
    if (!owns.rows.length) return null;
    const qty = Math.max(1, Math.round(Number(body.quantity) || 1));
    const ins = await client.query(
      `INSERT INTO project_items
         (project_id, item_id, is_custom, category_id, selection_type, source,
          name, description, base_price, unit, quantity,
          installed, install_cost, install_unit, option_of_line_id)
       VALUES ($1, NULL, true, $2, 'selected', 'custom',
          $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [projectId, body.categoryId || null, body.name,
       body.description || null,
       body.cost == null ? null : Number(body.cost),
       body.unit || null, qty,
       body.installed ?? null,
       body.installCost == null ? null : Number(body.installCost),
       body.installUnit || null,
       // pV2-BUILDUP-03 — when this custom line is a picked OPTION, link it to
       // its parent quote line so the Final Quote nests it under that item and
       // the item card lists it. Stays a real, counted, on-PDF line.
       body.optionOfLineId || null]
    );
    const rowId = ins.rows[0].id;
    await client.query(
      `UPDATE project_items SET logical_line_id = id WHERE id = $1 AND logical_line_id IS NULL`,
      [rowId]
    );
    // pV2-BUILDUP-01 (UI1): tag the line to the supplier it was added under
    // (the add-in-context-of-supplier flow). Mirrors the catalogue add's
    // source-supplier tick. Guarded to real supplier orgs; NULL = "to source".
    if (body.supplierOrgId) {
      await client.query(
        `INSERT INTO project_item_suppliers (project_item_id, supplier_org_id)
         SELECT $1, o.id FROM orgs o
          WHERE o.id = $2 AND o.type = 'supplier'
         ON CONFLICT (project_item_id, supplier_org_id) DO NOTHING`,
        [rowId, body.supplierOrgId]
      );
    }
    return lineById(client, rowId);
  });
}

/** pV2-BUILDUP-02 — supplier Customize: add child components under a line the
 *  supplier was ASKED to quote. Authority = the caller owns the parent line's
 *  per-supplier row (supplier_org_id = caller) — the supplier writes under THEIR
 *  OWN row (the UNIFY fan-out), never the agent's canonical row. Children are
 *  private, supplier-scoped project_items with parent_id set; `included` maps to
 *  selection_type (selected = in, liked = pencilled). Cost-only, excluded from
 *  the agent's canonical totals (which count supplier_org_id IS NULL). */
const COMPONENT_SELECT = `SELECT id, name, base_price, unit, quantity, category_id, kind, selection_type, description, image_url
     FROM project_items
    WHERE parent_id = $1 AND supplier_org_id = $2 AND deleted_at IS NULL
    ORDER BY created_at`;

/** pV2-BUILDUP-02 — the child components already on a line (for re-opening the
 *  Customize estimate). Supplier-scoped: only the caller's own children. */
async function listComponents(orgId, projectId, parentLineId) {
  const parent = await pool.query(
    `SELECT pi.name, pi.description, pi.install_description, pi.margin_pct, o.default_margin_pct
       FROM project_items pi
       JOIN orgs o ON o.id = $3
      WHERE pi.id = $1 AND pi.project_id = $2 AND pi.supplier_org_id = $3 AND pi.deleted_at IS NULL`,
    [parentLineId, projectId, orgId]
  );
  if (!parent.rows.length) return null;
  const r = await pool.query(COMPONENT_SELECT, [parentLineId, orgId]);
  const num = (v) => (v == null ? null : Number(v));
  return {
    components: r.rows,
    // The parent line's own name + description + services (the supplier edits
    // these — the final item the agent sees).
    parentName: parent.rows[0].name,
    parentDescription: parent.rows[0].description,
    parentServices: parent.rows[0].install_description,
    // The saved line margin (null = never set → fall back to the org default).
    marginPct: num(parent.rows[0].margin_pct),
    defaultMarginPct: num(parent.rows[0].default_margin_pct),
  };
}

/** pV2-INTENT-02 #4 — the AGENCY's CLIENT-FACING view of a supplier line's
 *  buildup: the parent + only client-facing children (extras/options,
 *  kind <> 'estimate'). NEVER the supplier's private cost buildup (estimate) —
 *  the RP-11 boundary. Agency-scoped: the caller must OWN THE PROJECT (they are
 *  not the line's supplier). read-only (the agency can't save the buildup). */
async function listComponentsForAgency(agencyOrgId, projectId, parentLineId) {
  const parent = await pool.query(
    `SELECT pi.name, pi.description, pi.install_description, pi.margin_pct, o.default_margin_pct
       FROM project_items pi
       JOIN projects proj ON proj.id = pi.project_id AND proj.org_id = $3 AND proj.deleted_at IS NULL
       LEFT JOIN orgs o ON o.id = pi.supplier_org_id
      WHERE pi.id = $1 AND pi.project_id = $2 AND pi.deleted_at IS NULL`,
    [parentLineId, projectId, agencyOrgId]
  );
  if (!parent.rows.length) return null;
  const r = await pool.query(
    `SELECT id, name, base_price, unit, quantity, category_id, kind, selection_type, description, image_url
       FROM project_items
      WHERE parent_id = $1 AND kind IS DISTINCT FROM 'estimate' AND deleted_at IS NULL
      ORDER BY created_at`,
    [parentLineId]
  );
  const num = (v) => (v == null ? null : Number(v));
  return {
    components: r.rows,
    parentName: parent.rows[0].name,
    parentDescription: parent.rows[0].description,
    parentServices: parent.rows[0].install_description,
    marginPct: num(parent.rows[0].margin_pct),
    defaultMarginPct: num(parent.rows[0].default_margin_pct),
    // The agency view is read-only — it never authors the supplier's buildup.
    readOnly: true,
  };
}

/** pV2-INTENT-02 — the AGENT adds a QUESTION (an unpriced request) as a child of
 *  the supplier's line: kind='question', cost null. It's the one component the
 *  agent may write (no price, no commitment) — the supplier prices it later, which
 *  flips it to 'extra' (see saveComponents). Agency-scoped: the caller must own the
 *  project. The child rides the LINE's supplier_org_id + category so it shows in
 *  the supplier's Customize; created_by (audit trigger) records the agent. */
async function addQuestion(agencyOrgId, projectId, parentLineId, { name, quantity, unit, description }) {
  return withTransaction(async (client) => {
    const line = await client.query(
      `SELECT pi.supplier_org_id, pi.category_id
         FROM project_items pi
         JOIN projects p ON p.id = pi.project_id AND p.org_id = $3 AND p.deleted_at IS NULL
        WHERE pi.id = $1 AND pi.project_id = $2 AND pi.deleted_at IS NULL
        LIMIT 1`,
      [parentLineId, projectId, agencyOrgId]
    );
    if (!line.rows.length) return null;
    const { supplier_org_id, category_id } = line.rows[0];
    const qty = Math.max(1, Math.round(Number(quantity) || 1));
    const ins = await client.query(
      `INSERT INTO project_items
         (project_id, item_id, is_custom, parent_id, supplier_org_id, category_id,
          selection_type, source, kind, name, base_price, unit, quantity, description)
       VALUES ($1, NULL, true, $2, $3, $4, 'selected', 'custom', 'question', $5, NULL, $6, $7, $8)
       RETURNING id`,
      [projectId, parentLineId, supplier_org_id, category_id, String(name).slice(0, 200),
       unit || null, qty, description || null]
    );
    await client.query(
      `UPDATE project_items SET logical_line_id = id WHERE id = $1 AND logical_line_id IS NULL`,
      [ins.rows[0].id]
    );
    return { id: ins.rows[0].id };
  });
}

/** pV2-BUILDUP-02 — RECONCILE the child components under a line the supplier was
 *  asked to quote (their own per-supplier row). Each input component with an `id`
 *  updates that child; without an `id` inserts a new one; any existing child not
 *  in the input is soft-deleted. Optionally sets the line's revised price
 *  (price_current) — the supplier's quote derived from the estimate. Children are
 *  private/supplier-scoped, excluded from the agent's canonical totals. */
async function saveComponents(orgId, projectId, parentLineId, components, revisedPrice, marginPct, parentName, parentDescription, parentServices, parentQuantity, parentUnit, parentUnitPrice, parentDetails) {
  const list = Array.isArray(components) ? components : [];
  return withTransaction(async (client) => {
    const parent = await client.query(
      `SELECT id FROM project_items
        WHERE id = $1 AND project_id = $2 AND supplier_org_id = $3 AND deleted_at IS NULL`,
      [parentLineId, projectId, orgId]
    );
    if (!parent.rows.length) return null; // not the supplier's line → 404
    const existing = await client.query(
      `SELECT id FROM project_items WHERE parent_id = $1 AND supplier_org_id = $2 AND deleted_at IS NULL`,
      [parentLineId, orgId]
    );
    const keep = new Set(list.filter((c) => c.id).map((c) => c.id));
    for (const row of existing.rows) {
      if (!keep.has(row.id)) {
        await client.query(`UPDATE project_items SET deleted_at = NOW() WHERE id = $1`, [row.id]);
      }
    }
    for (const c of list) {
      const qty = Math.max(1, Math.round(Number(c.quantity) || 1));
      const sel = c.included ? 'selected' : 'liked';
      const cost = c.cost == null ? null : Number(c.cost);
      // pV2-INTENT-02 — a QUESTION (agent's unpriced request) becomes a real
      // EXTRA the moment the supplier gives it a cost. Otherwise keep its kind
      // (question stays a question until priced); default to estimate.
      const kind = (c.kind === 'question' && cost != null) ? 'extra' : (c.kind || 'estimate');
      if (c.id && keep.has(c.id)) {
        await client.query(
          `UPDATE project_items SET name = $2, base_price = $3, unit = $4, quantity = $5,
             category_id = $6, kind = $7, selection_type = $8, description = $10, image_url = $11
            WHERE id = $1 AND supplier_org_id = $9`,
          [c.id, c.name, cost, c.unit || null, qty, c.categoryId || null, kind, sel, orgId,
           c.description || null, c.image || null]
        );
      } else {
        const ins = await client.query(
          `INSERT INTO project_items
             (project_id, item_id, is_custom, parent_id, supplier_org_id,
              category_id, selection_type, source, kind, name, base_price, unit, quantity, description, image_url)
           VALUES ($1, NULL, true, $2, $3, $4, $5, 'custom', $6, $7, $8, $9, $10, $11, $12)
           RETURNING id`,
          [projectId, parentLineId, orgId, c.categoryId || null, sel, kind,
           c.name, cost, c.unit || null, qty, c.description || null, c.image || null]
        );
        await client.query(
          `UPDATE project_items SET logical_line_id = id WHERE id = $1 AND logical_line_id IS NULL`,
          [ins.rows[0].id]
        );
      }
    }
    // The base row IS the parent line (the item cloned into the project) — persist
    // its editable quantity / unit so they survive a reopen. Do this BEFORE the
    // price_current division below so it divides by the NEW quantity.
    if (parentQuantity != null && Number.isFinite(Number(parentQuantity))) {
      await client.query(
        `UPDATE project_items SET quantity = GREATEST(1, $2) WHERE id = $1 AND supplier_org_id = $3`,
        [parentLineId, Math.round(Number(parentQuantity)), orgId]
      );
    }
    if (parentUnit !== undefined) {
      await client.query(
        `UPDATE project_items SET unit = $2 WHERE id = $1 AND supplier_org_id = $3`,
        [parentLineId, parentUnit || null, orgId]
      );
    }
    // The base cost the supplier edits IS the line's per-unit reference cost
    // (price_ref), copied at clone. Store it verbatim so nothing re-derives it.
    if (parentUnitPrice != null && Number.isFinite(Number(parentUnitPrice))) {
      await client.query(
        `UPDATE project_items SET price_ref = $2 WHERE id = $1 AND supplier_org_id = $3`,
        [parentLineId, Number(parentUnitPrice), orgId]
      );
    }
    // The supplier's estimate-derived quote for the line = the item TOTAL the
    // supplier enters. price_current is the per-UNIT rate (the line total derives
    // via lineTotalSql), so store total / qty. (qty=1 items → total = rate.)
    if (revisedPrice != null && Number.isFinite(Number(revisedPrice))) {
      await client.query(
        `UPDATE project_items
            SET price_current = $2 / GREATEST(COALESCE(quantity, 1), 1)
          WHERE id = $1 AND supplier_org_id = $3`,
        [parentLineId, Number(revisedPrice), orgId]
      );
    }
    // Save the line-level margin on the parent (BUILDUP-02): re-opening the
    // Customize estimate shows the same margin instead of re-deriving it.
    if (marginPct != null && Number.isFinite(Number(marginPct))) {
      await client.query(
        `UPDATE project_items SET margin_pct = $2 WHERE id = $1 AND supplier_org_id = $3`,
        [parentLineId, Number(marginPct), orgId]
      );
    }
    // The supplier's final item name + description for the line (what the agent
    // sees). Only touch a field when the client actually sent it.
    if (typeof parentName === 'string' && parentName.trim()) {
      await client.query(
        `UPDATE project_items SET name = $2 WHERE id = $1 AND supplier_org_id = $3`,
        [parentLineId, parentName.trim(), orgId]
      );
    }
    if (parentDescription !== undefined) {
      await client.query(
        `UPDATE project_items SET description = $2 WHERE id = $1 AND supplier_org_id = $3`,
        [parentLineId, parentDescription || null, orgId]
      );
    }
    if (parentServices !== undefined) {
      await client.query(
        `UPDATE project_items SET install_description = $2 WHERE id = $1 AND supplier_org_id = $3`,
        [parentLineId, parentServices || null, orgId]
      );
    }
    if (parentDetails !== undefined) {
      await client.query(
        `UPDATE project_items SET details = $2 WHERE id = $1 AND supplier_org_id = $3`,
        [parentLineId, parentDetails || null, orgId]
      );
    }
    // Clone-up to the library: ensure every named component exists as a reusable
    // `items` row (kind='component') for this org. INSERT-ONLY, deduped by name —
    // the project child is a SNAPSHOT, so editing it here never touches the
    // library copy, and vice-versa (independent, like a marketplace item and the
    // quote line it spawned).
    for (const c of list) {
      const nm = String(c.name || '').trim();
      if (!nm) continue;
      const exists = await client.query(
        `SELECT 1 FROM items WHERE org_id = $1 AND kind = 'component' AND deleted_at IS NULL AND lower(name) = lower($2) LIMIT 1`,
        [orgId, nm]
      );
      if (exists.rows.length) continue;
      await client.query(
        `INSERT INTO items (org_id, category_id, name, description, unit, base_price, kind, image_url, is_active, approval_status)
         VALUES ($1, $2, $3, $4, $5, $6, 'component', $7, true, 'approved')`,
        [orgId, c.categoryId || null, nm, c.description || null, c.unit || null,
         c.cost == null ? null : Number(c.cost), c.image || null]
      );
    }
    const rows = await client.query(COMPONENT_SELECT, [parentLineId, orgId]);
    return rows.rows;
  });
}

/** pV2-BUILDUP-02 — the supplier's reusable component LIBRARY: real `items`
 *  rows of kind='component', owned by the org. Same table as marketplace items,
 *  but kind='component' rows are surfaced ONLY here (Customize Explore) — the
 *  marketplace browse (item.service.getAll) filters them out. Private/org-scoped;
 *  q optional (empty = the whole list). */
async function listMyComponents(orgId, q) {
  const term = `%${String(q || '').replace(/[%_\\]/g, '\\$&')}%`;
  const r = await pool.query(
    `SELECT id, name, base_price, unit, category_id, kind, description, image_url
       FROM items
      WHERE org_id = $1 AND kind = 'component' AND is_active = true AND deleted_at IS NULL
        AND ($2 = '%%' OR name ILIKE $2)
      ORDER BY lower(name)
      LIMIT 100`,
    [orgId, term]
  );
  return r.rows;
}

/** Has this item been sent for a quote on this project? Once sent the quote
 *  row is READ-ONLY — edits happen in the inbox thread, not the quote (Liam
 *  2026-07-08, pV2-CART-01). Send-state is project_items.status now: NULL =
 *  still in cart, anything else = briefed/negotiating (pV2-UNIFY-01). */
async function isItemSent(projectId, lineId) {
  // `lineId` is the project_items ROW id (pV2-CUSTOMS-01: custom lines have no
  // catalogue item_id, so the row id is the only stable key across all lines).
  const r = await pool.query(
    `SELECT 1 FROM project_items
      WHERE project_id = $1 AND id = $2
        AND status IS NOT NULL AND deleted_at IS NULL
      LIMIT 1`,
    [projectId, lineId]
  );
  return r.rows.length > 0;
}

/** pV2-QUANTITY-01 — set the quantity on a live quote line. Returns the
 *  updated line, false if no such live line, null if not the org's, 'locked'
 *  if the item is out for quote (read-only in the quote).
 *  Single write (the ownership SELECT + the UPDATE) — no transaction needed
 *  (Rule 1): the UPDATE re-scopes by project_id, so the ownership check can't
 *  be raced into a cross-org write. */
async function updateItem(orgId, projectId, lineId, patch) {
  // `lineId` is the project_items ROW id (pV2-CUSTOMS-01) — the only key that
  // works for custom lines (no catalogue item_id).
  const owns = await pool.query(
    `SELECT 1 FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
    [projectId, orgId]
  );
  if (!owns.rows.length) return null;
  if (await isItemSent(projectId, lineId)) return 'locked';
  const sets = [];
  const vals = [projectId, lineId];
  if (patch.quantity !== undefined) {
    vals.push(patch.quantity);
    sets.push(`quantity = $${vals.length}`);
  }
  if (patch.installed !== undefined) {
    vals.push(patch.installed); // boolean | null
    sets.push(`installed = $${vals.length}`);
  }
  if (!sets.length) return false; // nothing to change
  const r = await pool.query(
    `UPDATE project_items SET ${sets.join(', ')}
      WHERE project_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING id`,
    vals
  );
  if (!r.rows.length) return false; // no live line for this id
  return lineById(pool, r.rows[0].id);
}

/** Edit a line's free-text details — name / description / Services
 *  (install_description) — so the supplier can RECORD what they changed on the
 *  line (e.g. "upgraded to Gourmet menu; added fridge"). Unlike updateItem this
 *  is NOT lock-gated: the supplier annotates the line WHILE it's out for quote.
 *  Authority: the caller owns the row — either their own per-supplier fan-out
 *  row (supplier editing the line they were asked to quote) OR the project's
 *  canonical row (the agent). Only provided fields change. Returns the line,
 *  null if not the caller's, false if no live row. */
async function updateLineDetails(orgId, projectId, lineId, patch) {
  const auth = await pool.query(
    `SELECT pi.id
       FROM project_items pi
       JOIN projects p ON p.id = pi.project_id
      WHERE pi.id = $1 AND pi.project_id = $2 AND pi.deleted_at IS NULL
        AND (pi.supplier_org_id = $3 OR (pi.supplier_org_id IS NULL AND p.org_id = $3))`,
    [lineId, projectId, orgId]
  );
  if (!auth.rows.length) return null;
  const sets = [];
  const vals = [lineId];
  if (patch.name !== undefined)        { vals.push(patch.name);        sets.push(`name = $${vals.length}`); }
  if (patch.description !== undefined) { vals.push(patch.description); sets.push(`description = $${vals.length}`); }
  if (patch.services !== undefined)    { vals.push(patch.services);    sets.push(`install_description = $${vals.length}`); }
  if (patch.details !== undefined)     { vals.push(patch.details);     sets.push(`details = $${vals.length}`); }
  // Agent-editable line fields (their own custom lines): cost/unit/category.
  if (patch.cost !== undefined)        { vals.push(patch.cost);        sets.push(`base_price = $${vals.length}`); }
  if (patch.unit !== undefined)        { vals.push(patch.unit);        sets.push(`unit = $${vals.length}`); }
  if (patch.categoryId !== undefined)  { vals.push(patch.categoryId);  sets.push(`category_id = $${vals.length}`); }
  if (!sets.length) return false;
  const r = await pool.query(
    `UPDATE project_items SET ${sets.join(', ')} WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
    vals
  );
  if (!r.rows.length) return false;
  return lineById(pool, r.rows[0].id);
}

/** pV2-BUILDUP-04 — set the AGENT's client-facing description on ANY line in
 *  their own project (the Quote document text). Authority is PROJECT ownership
 *  (p.org_id = orgId), not line ownership — it's the agent's quote, and it writes
 *  a SEPARATE column (quote_description), never the supplier's `description`.
 *  Pass null/'' to clear (falls back to the supplier text). Returns the line,
 *  null if the line isn't in the caller's project. */
async function setQuoteDescription(orgId, projectId, lineId, text) {
  const auth = await pool.query(
    `SELECT pi.id
       FROM project_items pi
       JOIN projects p ON p.id = pi.project_id
      WHERE pi.id = $1 AND pi.project_id = $2 AND pi.deleted_at IS NULL AND p.org_id = $3`,
    [lineId, projectId, orgId]
  );
  if (!auth.rows.length) return null;
  const value = text == null || text === '' ? null : text;
  const r = await pool.query(
    `UPDATE project_items SET quote_description = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
    [lineId, value]
  );
  if (!r.rows.length) return null;
  return lineById(pool, r.rows[0].id);
}

/** Soft-remove an item from the project's quote. Returns true if a row was
 *  removed, false if none, null if the project isn't the org's, 'locked' if
 *  the item is out for quote (read-only in the quote). */
async function removeItem(orgId, projectId, lineId) {
  // `lineId` is the project_items ROW id (pV2-CUSTOMS-01).
  const owns = await pool.query(
    `SELECT 1 FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
    [projectId, orgId]
  );
  if (!owns.rows.length) return null;
  if (await isItemSent(projectId, lineId)) return 'locked';
  const r = await pool.query(
    `UPDATE project_items SET deleted_at = NOW()
      WHERE project_id = $1 AND id = $2 AND deleted_at IS NULL
      RETURNING id`,
    [projectId, lineId]
  );
  return r.rows.length > 0;
}

// ── pV2-RECOMMEND: brief → recommended items (ported from v1) — DORMANT (S2) ──
// The AI parse-brief returns category slugs; map them to the DB catalogue
// category NAMES (AI_TO_DB, now defined near create() + shared with the
// scaffold), then run the matchItems matcher per category and add its picks to
// the project's quote. Dormant until project_items lands (S2); its route is
// unwired. The Estimate tab then displays them grouped by category.

/** A starting set, not the whole catalogue — the human curates on the
 *  Estimate/Marketplace. Top N matched items (score-sorted) per category. */
const RECOMMEND_PER_CATEGORY = 5;
/** Single-choice categories — one hire fills the need (you book ONE venue), so
 *  recommend proposes the single top pick, not a list that would sum (Liam
 *  2026-11-04). The human can add alternatives from the marketplace. */
const SINGLE_PICK = new Set(['Venues']);

/** LOW end of a budget band (v1 lowOfBand) — "£15k–£20k" → 15000; null when
 *  unknown. Keeps the per-category budget conservative for the matcher. */
function lowOfBand(s) {
  if (!s) return null;
  const norm = String(s).replace(/[£,]/g, '').replace(/–|—/g, '-');
  if (/unknown|tbc/i.test(norm)) return null;
  const range = norm.match(/(\d+(?:\.\d+)?)\s*([kKmM])?\s*-\s*(\d+(?:\.\d+)?)\s*([kKmM])?/);
  const toNum = (n, sfx) => {
    const base = parseFloat(n);
    if ((sfx || '').toLowerCase() === 'k') return base * 1000;
    if ((sfx || '').toLowerCase() === 'm') return base * 1_000_000;
    return base;
  };
  if (range) return Math.round(toNum(range[1], range[2]));
  const single = norm.match(/(\d+(?:\.\d+)?)\s*([kKmM])?/);
  return single ? Math.round(toNum(single[1], single[2])) : null;
}

/** Recommend + add items for a project from its stored parsed brief. For each
 *  briefed category: resolve the DB category, run matchItems, add the top
 *  picks to the quote (via addItem — idempotent, snapshots + smart-fill qty).
 *  Returns a per-category summary. null if the project isn't the org's. */
async function recommend(orgId, projectId) {
  const pr = await pool.query(
    `SELECT parsed_brief_json FROM projects
      WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
    [projectId, orgId]
  );
  if (!pr.rows.length) return null;
  const brief = pr.rows[0].parsed_brief_json;
  const cats = Array.isArray(brief?.categories) ? brief.categories : [];

  // PHASE 1 — match every category CONCURRENTLY (the slow part). Each is one
  // Haiku round-trip (~7-8s); serial was sum-of-categories (40-50s). The reads
  // here are short pool queries (auto-released), and matchItems holds no pg
  // connection across the AI call — so no pool pressure. projectId=null skips
  // the per-category match cache (we add the items directly).
  const matched = await Promise.all(
    cats.map(async (c) => {
      const dbName = AI_TO_DB[c.categoryId];
      if (!dbName) return null;
      const catRow = await pool.query(
        // REBUILD: categories are catalogue-only (no `namespace` column); a
        // top-level category is simply parent_id IS NULL (matches scaffoldCategories).
        `SELECT id FROM categories
          WHERE name = $1 AND parent_id IS NULL AND deleted_at IS NULL
          LIMIT 1`,
        [dbName]
      );
      if (!catRow.rows.length) return null;
      const categoryId = catRow.rows[0].id;
      const catBrief = (c.oneLiner || c.categoryLabel || dbName).trim();
      const budget = lowOfBand(c.budgetEstimate);
      try {
        const m = await matching.matchItems(catBrief, categoryId, budget, null);
        const cap = SINGLE_PICK.has(dbName) ? 1 : RECOMMEND_PER_CATEGORY;
        return { dbName, picks: (m.matched_items || []).slice(0, cap) };
      } catch (err) {
        return { dbName, picks: [], error: err.message };
      }
    })
  );

  // PHASE 2 — add SEQUENTIALLY. addItem opens a transaction each; fanning these
  // out under the Phase-1 Promise.all would risk exhausting the pool (audit
  // H1). The adds are fast DB writes, so serial cost is negligible.
  const results = [];
  let totalAdded = 0;
  for (const m of matched) {
    if (!m) continue;
    let added = 0;
    for (const it of m.picks) {
      // Add via the PORTED line layer (rebuild project_items shape) — the
      // legacy local addItem targets dropped columns (supplier_org_id,
      // items.image_url) and is not used by the rebuild quote.
      const line = await projectLines.addItem(orgId, projectId, it.item_id, null, it.quantity ?? null);
      if (line) added += 1;
    }
    totalAdded += added;
    results.push(m.error ? { category: m.dbName, added, error: m.error } : { category: m.dbName, added });
  }
  return { categories: results, totalAdded };
}

/** Soft-delete a DRAFT project the org owns (sets deleted_at + deleted_by).
 *  Draft-gated: active/completed projects aren't deletable this way (they'd be
 *  archived later). Org-scoped (org_id is sacred — never from the body). Returns
 *  true when a row was soft-deleted, false otherwise (not found, not the org's,
 *  already deleted, or not draft) — the route turns false into a 404. */
async function softDelete(orgId, projectId, userId = null) {
  const { rowCount } = await pool.query(
    `UPDATE projects
        SET deleted_at = NOW(), deleted_by = $3
      WHERE id = $2 AND org_id = $1 AND deleted_at IS NULL
        AND COALESCE(status, 'draft') = 'draft'`,
    [orgId, projectId, userId]
  );
  return rowCount > 0;
}

module.exports = {
  listForOrg, listClientNames, getDetail, updateDetail, create, previewNextRef, softDelete,
  listItems, getEstimate, addItem, addCustomItem, saveComponents, listComponents, listComponentsForAgency, addQuestion, listMyComponents, removeItem, updateItem, updateLineDetails, setQuoteDescription, recommend,
  resolveStatus, DEFAULT_STATUS, toCard, linesByIds, emptyEstimate,
};
