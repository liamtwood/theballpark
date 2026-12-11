// pV2-ADMIN-ORG-PROFILE-EDIT-01 — shared org-profile projection + update builder,
// so the self-serve PUT /api/organisation and the admin PUT /api/admin/orgs/:id
// use ONE definition (no duplicated field-set logic). camelCase out.

// v2dev: the full address lives in the addresses satellite, surfaced via the org's
// primary address (orgs.primary_address_id). The profile editor edits that one
// address — line1 (aliased AS address) + line2 + city + region + postcode + country
// + its codelist type. latitude/longitude stay out of the profile UI for now.
const ORG_PROFILE_SELECT = `SELECT o.id, o.name, o.description, o.website, o.social_links, o.email, o.phone, o.ref_prefix, o.ref_counter,
       o.default_vat_pct, o.default_margin_pct, o.default_contingency_pct, o.default_currency,
       o.logo_url, o.cover_image_url, o.image_display, o.images, o.terms_pdf_url, o.company_number,
       o.standard_hire_min_days, o.standard_hire_max_days,
       a.line1 AS address, a.line2 AS line2, a.city AS city, a.region AS region,
       a.postcode AS postcode, a.country AS country, a.type AS address_type
  FROM orgs o
  LEFT JOIN addresses a ON a.id = o.primary_address_id AND a.deleted_at IS NULL
 WHERE o.id = $1 AND o.deleted_at IS NULL`;

function toProfile(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    website: row.website ?? null,
    // pV2-SOCIAL-LINKS-01 — jsonb map keyed by platform (linkedin/facebook/…).
    socialLinks: (row.social_links && typeof row.social_links === 'object') ? row.social_links : {},
    address: row.address ?? null,   // v2dev: addresses satellite (line1)
    line2: row.line2 ?? null,
    city: row.city ?? null,
    region: row.region ?? null,
    postcode: row.postcode ?? null,
    addressType: row.address_type ?? null,
    email: row.email,
    phone: row.phone,
    country: row.country ?? null,
    refPrefix: row.ref_prefix,
    refCounter: Number(row.ref_counter ?? 0),
    defaultCurrency: row.default_currency ?? 'GBP',
    defaultVatPct: Number(row.default_vat_pct ?? 0),
    defaultMarginPct: Number(row.default_margin_pct ?? 0),
    defaultContingencyPct: Number(row.default_contingency_pct ?? 0),
    logoUrl: row.logo_url ?? null,
    coverImageUrl: row.cover_image_url ?? null,
    imageDisplay: row.image_display ?? 'cover',
    images: Array.isArray(row.images) ? row.images : [],
    termsPdfUrl: row.terms_pdf_url ?? null,
    companyNumber: row.company_number ?? null,
    // pV2-STORE-HIRE-UNIT-01 — supplier's standard hire window (days), shown on
    // standard-hire items (time_unit = 'standard'). Either/both may be null.
    standardHireMinDays: row.standard_hire_min_days ?? null,
    standardHireMaxDays: row.standard_hire_max_days ?? null,
  };
}

/**
 * Build a partial UPDATE from a parsed OrganisationUpdateSchema body.
 * Returns { sets, vals } where vals are the column values in order; the caller
 * pushes the id as the final placeholder and appends `WHERE id = $N`.
 * `images` (jsonb) is serialized + cast. Empty-string clears mirror the
 * documented self-serve rules (description/refPrefix/country/companyNumber).
 */
function buildOrgUpdate(p) {
  const map = {
    name: p.name,
    description: p.description === '' ? null : p.description,
    website: p.website === '' ? null : p.website,
    // address/city/country intentionally omitted on v2dev (addresses satellite).
    email: p.email,
    phone: p.phone,
    ref_prefix: p.refPrefix === '' ? null : p.refPrefix,
    default_currency: p.defaultCurrency,
    default_vat_pct: p.defaultVatPct,
    default_margin_pct: p.defaultMarginPct,
    default_contingency_pct: p.defaultContingencyPct,
    logo_url: p.logoUrl,
    cover_image_url: p.coverImageUrl,
    image_display: p.imageDisplay,
    terms_pdf_url: p.termsPdfUrl,
    company_number: p.companyNumber === '' ? null : p.companyNumber,
    // pV2-STORE-HIRE-UNIT-01 — '' / null clears; otherwise an integer day count.
    standard_hire_min_days: p.standardHireMinDays === '' ? null : p.standardHireMinDays,
    standard_hire_max_days: p.standardHireMaxDays === '' ? null : p.standardHireMaxDays,
  };
  const sets = [];
  const vals = [];
  for (const [col, val] of Object.entries(map)) {
    if (val !== undefined) {
      vals.push(val);
      sets.push(`${col} = $${vals.length}`);
    }
  }
  if (p.images !== undefined) {
    vals.push(JSON.stringify(p.images));
    sets.push(`images = $${vals.length}::jsonb`);
  }
  // pV2-SOCIAL-LINKS-01 — the social map replaces wholesale (the editor sends the
  // full set); empty/blank entries are dropped so the stored map stays tidy.
  if (p.socialLinks !== undefined) {
    const clean = {};
    for (const [k, v] of Object.entries(p.socialLinks || {})) {
      const t = typeof v === 'string' ? v.trim() : '';
      if (t) clean[k] = t;
    }
    vals.push(JSON.stringify(clean));
    sets.push(`social_links = $${vals.length}::jsonb`);
  }
  return { sets, vals };
}

module.exports = { ORG_PROFILE_SELECT, toProfile, buildOrgUpdate };
